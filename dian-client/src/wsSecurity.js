'use strict'

/**
 * Construccion y firma del sobre SOAP con WS-Security para los servicios
 * de facturacion electronica de la DIAN (WcfDianCustomerServices).
 *
 * La DIAN exige que la peticion SOAP venga firmada con WS-Security:
 *   - Un elemento <wsu:Timestamp> (Created / Expires).
 *   - Un <wsse:BinarySecurityToken> con el certificado X.509 en base64.
 *   - Una firma <ds:Signature> que cubre el Timestamp y el Body, usando
 *     canonicalizacion exclusiva (exc-c14n), digest SHA-256 y firma RSA-SHA256.
 *   - Un <wsse:SecurityTokenReference> que apunta al BinarySecurityToken.
 *
 * Para la canonicalizacion y el calculo de la firma XML usamos `xml-crypto`
 * junto con `@xmldom/xmldom`, que son las librerias estandar para XMLDSig en
 * Node. Ver package.json de este cliente.
 */

const crypto = require('crypto')
const { SignedXml } = require('xml-crypto')

const NS = {
  soap: 'http://www.w3.org/2003/05/soap-envelope',
  wcf: 'http://wcf.dian.colombia',
  wsse: 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd',
  wsu: 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd',
  wsa: 'http://www.w3.org/2005/08/addressing'
}

const BASE64_BINARY = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary'
const X509_TOKEN = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3'

function randomId (prefix) {
  return prefix + '-' + crypto.randomBytes(16).toString('hex')
}

/**
 * KeyInfo personalizado: SecurityTokenReference que referencia el
 * BinarySecurityToken incluido en el header (esquema "Reference").
 * xml-crypto v6 envuelve este contenido en <ds:KeyInfo>.
 */
function keyInfoContent (bstId) {
  return (
    '<wsse:SecurityTokenReference xmlns:wsse="' + NS.wsse + '">' +
      '<wsse:Reference URI="#' + bstId + '" ValueType="' + X509_TOKEN + '"/>' +
    '</wsse:SecurityTokenReference>'
  )
}

/**
 * Construye el sobre SOAP firmado para una operacion de la DIAN.
 *
 * @param {Object} opts
 * @param {string} opts.action     Nombre de la operacion (ej. "SendBillSync").
 * @param {string} opts.bodyXml    Contenido interno del <soap:Body> ya serializado.
 * @param {string} opts.to         URL del endpoint (wsa:To).
 * @param {Buffer|string} opts.privateKeyPem  Clave privada en PEM.
 * @param {string} opts.certificateDer        Certificado X.509 en base64 (DER).
 * @param {number} [opts.ttlSeconds=60]       Vigencia del Timestamp en segundos.
 * @returns {string}  Sobre SOAP firmado, listo para enviar.
 */
function buildSignedEnvelope (opts) {
  const {
    action,
    bodyXml,
    to,
    privateKeyPem,
    certificateDer,
    ttlSeconds = 60
  } = opts

  const tsId = randomId('TS')
  const bstId = randomId('X509')
  const bodyId = randomId('id')

  const created = new Date()
  const expires = new Date(created.getTime() + ttlSeconds * 1000)
  const createdStr = created.toISOString().replace(/\.\d+Z$/, 'Z')
  const expiresStr = expires.toISOString().replace(/\.\d+Z$/, 'Z')

  const soapAction = 'http://wcf.dian.colombia/IWcfDianCustomerServices/' + action

  // Sobre sin firmar. Marcamos Timestamp y Body con wsu:Id para referenciarlos.
  const unsigned =
    '<soap:Envelope xmlns:soap="' + NS.soap + '" xmlns:wcf="' + NS.wcf + '">' +
      '<soap:Header>' +
        '<wsse:Security xmlns:wsse="' + NS.wsse + '" xmlns:wsu="' + NS.wsu + '" soap:mustUnderstand="true">' +
          '<wsu:Timestamp wsu:Id="' + tsId + '">' +
            '<wsu:Created>' + createdStr + '</wsu:Created>' +
            '<wsu:Expires>' + expiresStr + '</wsu:Expires>' +
          '</wsu:Timestamp>' +
          '<wsse:BinarySecurityToken EncodingType="' + BASE64_BINARY + '" ' +
            'ValueType="' + X509_TOKEN + '" wsu:Id="' + bstId + '">' +
            certificateDer +
          '</wsse:BinarySecurityToken>' +
        '</wsse:Security>' +
        '<wsa:Action xmlns:wsa="' + NS.wsa + '">' + soapAction + '</wsa:Action>' +
        '<wsa:To xmlns:wsa="' + NS.wsa + '" xmlns:wsu="' + NS.wsu + '" wsu:Id="' + randomId('id') + '">' + to + '</wsa:To>' +
      '</soap:Header>' +
      '<soap:Body xmlns:wsu="' + NS.wsu + '" wsu:Id="' + bodyId + '">' +
        bodyXml +
      '</soap:Body>' +
    '</soap:Envelope>'

  const sig = new SignedXml({
    privateKey: privateKeyPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#'
  })

  const transforms = ['http://www.w3.org/2001/10/xml-exc-c14n#']
  const digestAlgorithm = 'http://www.w3.org/2001/04/xmlenc#sha256'

  // Firmamos Timestamp y Body por su wsu:Id.
  sig.addReference({
    xpath: "//*[local-name(.)='Timestamp']",
    transforms,
    digestAlgorithm
  })
  sig.addReference({
    xpath: "//*[local-name(.)='Body']",
    transforms,
    digestAlgorithm
  })

  sig.getKeyInfoContent = () => keyInfoContent(bstId)

  sig.computeSignature(unsigned, {
    prefix: 'ds',
    location: {
      reference: "//*[local-name(.)='Security']",
      action: 'append'
    }
  })

  return sig.getSignedXml()
}

module.exports = { buildSignedEnvelope, NS }
