'use strict'

/**
 * Parseo de las respuestas SOAP de los servicios de la DIAN.
 *
 * No usamos un parser XML completo para mantener el cliente ligero: extraemos
 * los campos relevantes con expresiones regulares tolerantes a prefijos de
 * namespace (a:IsValid, b:StatusCode, etc.). Para un uso mas estricto se puede
 * sustituir por @xmldom/xmldom + xpath.
 */

function pick (xml, tag) {
  // Captura <prefijo:tag ...>valor</prefijo:tag> ignorando el prefijo.
  const re = new RegExp('<(?:[a-zA-Z0-9]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9]+:)?' + tag + '>')
  const m = xml.match(re)
  return m ? decode(m[1].trim()) : null
}

function pickAll (xml, tag) {
  const re = new RegExp('<(?:[a-zA-Z0-9]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9]+:)?' + tag + '>', 'g')
  const out = []
  let m
  while ((m = re.exec(xml)) !== null) {
    out.push(decode(m[1].trim()))
  }
  return out
}

function decode (s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function toBool (v) {
  return v == null ? null : /^true$/i.test(v)
}

/**
 * Detecta un soap:Fault y devuelve su descripcion, o null si no hay fault.
 */
function parseFault (xml) {
  if (!/(:|<)Fault[\s>]/.test(xml)) return null
  const reason = pick(xml, 'Text') || pick(xml, 'faultstring')
  const code = pick(xml, 'Value') || pick(xml, 'faultcode')
  return { code, reason }
}

/**
 * Normaliza la respuesta de SendBillSync / SendTestSetAsync / GetStatus.
 * Los servicios comparten en gran medida la misma estructura de resultado.
 */
function parseDianResponse (xml) {
  const fault = parseFault(xml)
  if (fault) {
    return { ok: false, fault, raw: xml }
  }

  return {
    ok: true,
    isValid: toBool(pick(xml, 'IsValid')),
    statusCode: pick(xml, 'StatusCode'),
    statusDescription: pick(xml, 'StatusDescription'),
    statusMessage: pick(xml, 'StatusMessage'),
    errorMessages: pickAll(xml, 'string'),
    xmlDocumentKey: pick(xml, 'XmlDocumentKey'),
    trackId: pick(xml, 'ZipKey') || pick(xml, 'TrackId'),
    xmlBase64Bytes: pick(xml, 'XmlBase64Bytes'),
    raw: xml
  }
}

module.exports = { parseDianResponse, parseFault, pick, pickAll }
