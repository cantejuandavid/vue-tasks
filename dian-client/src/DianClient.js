'use strict'

/**
 * Cliente para los servicios de facturacion electronica de la DIAN (Colombia):
 * WcfDianCustomerServices.
 *
 * Operaciones soportadas:
 *   - sendTestSetAsync : envio del set de pruebas durante la habilitacion.
 *   - sendBillSync     : envio sincrono de un documento (respuesta inmediata).
 *   - sendBillAsync    : envio asincrono (devuelve TrackId / ZipKey).
 *   - getStatus        : consulta del estado por CUFE/CUDE (trackId).
 *   - getStatusZip     : consulta del estado devolviendo el ApplicationResponse.
 *
 * El cliente arma el sobre SOAP firmado con WS-Security (ver wsSecurity.js),
 * empaqueta el XML UBL firmado en un ZIP base64 (ver zip.js) y hace la peticion
 * HTTPS. NO firma el documento UBL (XAdES): ese XML debe llegar ya firmado,
 * porque la firma del documento depende de tu politica de firma. Este cliente
 * se encarga del transporte y de la firma del mensaje SOAP.
 *
 * Autenticacion: se firma con clave privada + certificado en formato PEM. Si
 * tienes un .p12/.pfx, conviertelo con OpenSSL:
 *   openssl pkcs12 -in cert.pfx -nocerts -nodes  -out key.pem
 *   openssl pkcs12 -in cert.pfx -clcerts -nokeys -out cert.pem
 */

const https = require('https')
const { URL } = require('url')

const { buildSignedEnvelope, NS } = require('./wsSecurity')
const { zipToBase64, unzipBase64ToXml } = require('./zip')
const { parseDianResponse } = require('./parseResponse')

const ENDPOINTS = {
  habilitacion: 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc',
  produccion: 'https://vpfe.dian.gov.co/WcfDianCustomerServices.svc'
}

class DianClient {
  /**
   * @param {Object} opts
   * @param {'habilitacion'|'produccion'|string} [opts.environment='habilitacion']
   *        Ambiente predefinido, o una URL de endpoint personalizada.
   * @param {Buffer|string} opts.privateKeyPem   Clave privada en PEM.
   * @param {Buffer|string} opts.certificatePem  Certificado X.509 en PEM.
   * @param {number} [opts.timeoutMs=60000]      Espera maxima por peticion.
   */
  constructor (opts = {}) {
    const env = opts.environment || 'habilitacion'
    this.endpoint = ENDPOINTS[env] || env
    this.timeoutMs = opts.timeoutMs || 60000

    if (!opts.privateKeyPem || !opts.certificatePem) {
      throw new Error(
        'Se requieren opts.privateKeyPem y opts.certificatePem (formato PEM).\n' +
        'Si tienes un .pfx, conviertelo con OpenSSL (ver cabecera de DianClient.js).'
      )
    }
    this.privateKeyPem = String(opts.privateKeyPem)
    this.certificateDer = pemCertToDerBase64(String(opts.certificatePem))
  }

  /**
   * Envia un documento (factura/nota) ya firmado en UBL de forma sincrona.
   * @param {Object} p
   * @param {string} p.fileName  Nombre logico del ZIP (ej. "fAB12345678.zip").
   * @param {Buffer|string} p.signedXml  XML UBL firmado (XAdES).
   * @returns {Promise<Object>} Respuesta normalizada.
   */
  async sendBillSync ({ fileName, signedXml }) {
    return this._sendBill('SendBillSync', fileName, signedXml)
  }

  /** Envio asincrono; la DIAN responde con un TrackId/ZipKey. */
  async sendBillAsync ({ fileName, signedXml }) {
    return this._sendBill('SendBillAsync', fileName, signedXml)
  }

  /** Envio del set de pruebas de habilitacion. Requiere testSetId. */
  async sendTestSetAsync ({ fileName, signedXml, testSetId }) {
    const xmlBase64 = zipToBase64(innerXmlName(fileName), signedXml)
    const body =
      '<wcf:SendTestSetAsync>' +
        '<wcf:fileName>' + escapeXml(fileName) + '</wcf:fileName>' +
        '<wcf:contentFile>' + xmlBase64 + '</wcf:contentFile>' +
        '<wcf:testSetId>' + escapeXml(testSetId) + '</wcf:testSetId>' +
      '</wcf:SendTestSetAsync>'
    return this._call('SendTestSetAsync', body)
  }

  /** Consulta el estado de un documento por su trackId (CUFE/CUDE). */
  async getStatus ({ trackId }) {
    const body =
      '<wcf:GetStatus>' +
        '<wcf:trackId>' + escapeXml(trackId) + '</wcf:trackId>' +
      '</wcf:GetStatus>'
    return this._call('GetStatus', body)
  }

  /** Consulta el estado devolviendo el ApplicationResponse (ZIP en base64). */
  async getStatusZip ({ trackId }) {
    const body =
      '<wcf:GetStatusZip>' +
        '<wcf:trackId>' + escapeXml(trackId) + '</wcf:trackId>' +
      '</wcf:GetStatusZip>'
    return this._call('GetStatusZip', body)
  }

  /**
   * Recupera el XML de un documento a partir de su clave (CUFE/CUDE).
   * La DIAN responde con el XML empaquetado en un ZIP y codificado en base64
   * (campo XmlBase64Bytes); este metodo lo decodifica y devuelve el XML.
   *
   * @param {Object} p
   * @param {string} p.documentKey  Clave del documento (CUFE/CUDE).
   * @returns {Promise<Object>} Respuesta normalizada con campos extra:
   *   - xmlFileName : nombre del XML dentro del ZIP.
   *   - xml         : contenido del XML (string), o null si no vino / fallo.
   *   - xmlError    : mensaje si el ZIP no se pudo decodificar.
   */
  async getXmlByDocumentKey ({ documentKey }) {
    const body =
      '<wcf:GetXmlByDocumentKey>' +
        '<wcf:trackId>' + escapeXml(documentKey) + '</wcf:trackId>' +
      '</wcf:GetXmlByDocumentKey>'
    const res = await this._call('GetXmlByDocumentKey', body)

    if (res.ok && res.xmlBase64Bytes) {
      try {
        const { fileName, xml } = unzipBase64ToXml(res.xmlBase64Bytes)
        res.xmlFileName = fileName
        res.xml = xml
      } catch (e) {
        // Algunos ambientes devuelven el XML en base64 sin empaquetar en ZIP.
        try {
          res.xml = Buffer.from(res.xmlBase64Bytes, 'base64').toString('utf8')
          res.xmlFileName = null
        } catch (_) {
          res.xml = null
          res.xmlError = e.message
        }
      }
    } else {
      res.xml = null
    }
    return res
  }

  // ---- internos -----------------------------------------------------------

  async _sendBill (action, fileName, signedXml) {
    const xmlBase64 = zipToBase64(innerXmlName(fileName), signedXml)
    const body =
      '<wcf:' + action + '>' +
        '<wcf:fileName>' + escapeXml(fileName) + '</wcf:fileName>' +
        '<wcf:contentFile>' + xmlBase64 + '</wcf:contentFile>' +
      '</wcf:' + action + '>'
    return this._call(action, body)
  }

  async _call (action, bodyXml) {
    const envelope = buildSignedEnvelope({
      action,
      bodyXml,
      to: this.endpoint,
      privateKeyPem: this.privateKeyPem,
      certificateDer: this.certificateDer
    })

    const raw = await this._post(action, envelope)
    return parseDianResponse(raw)
  }

  _post (action, envelope) {
    const url = new URL(this.endpoint)
    const soapAction = 'http://wcf.dian.colombia/IWcfDianCustomerServices/' + action

    const payload = Buffer.from(envelope, 'utf8')
    const options = {
      method: 'POST',
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      headers: {
        // SOAP 1.2: la action va dentro del Content-Type.
        'Content-Type': 'application/soap+xml; charset=utf-8; action="' + soapAction + '"',
        'Content-Length': payload.length
      }
    }

    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          // Un 500 con soap:Fault sigue siendo una respuesta parseable.
          resolve(Buffer.concat(chunks).toString('utf8'))
        })
      })
      req.on('error', reject)
      req.setTimeout(this.timeoutMs, () => {
        req.destroy(new Error('Tiempo de espera agotado (' + this.timeoutMs + ' ms) al llamar ' + action))
      })
      req.write(payload)
      req.end()
    })
  }
}

/** El nombre interno del XML dentro del ZIP suele ser el mismo con .xml. */
function innerXmlName (fileName) {
  return fileName.replace(/\.zip$/i, '') + '.xml'
}

function escapeXml (s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Convierte un certificado PEM a su contenido DER en base64 (sin cabeceras). */
function pemCertToDerBase64 (pem) {
  const m = pem.match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/)
  if (!m) throw new Error('El certificado PEM no tiene el formato esperado (falta BEGIN/END CERTIFICATE).')
  return m[1].replace(/\s+/g, '')
}

DianClient.ENDPOINTS = ENDPOINTS
DianClient.NS = NS

module.exports = { DianClient }
