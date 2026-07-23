'use strict'

/**
 * Ejemplo: descarga del XML de un documento por su clave (GetXmlByDocumentKey).
 *
 * Uso:
 *   DIAN_KEY_PEM=key.pem DIAN_CERT_PEM=cert.pem DIAN_DOC_KEY=<cufe> \
 *     node examples/getXmlByDocumentKey.js [salida.xml]
 *
 * Si se pasa una ruta de salida, el XML recuperado se guarda alli.
 */

const fs = require('fs')
const { DianClient } = require('../src')

async function main () {
  const client = new DianClient({
    environment: 'habilitacion',
    privateKeyPem: fs.readFileSync(env('DIAN_KEY_PEM')),
    certificatePem: fs.readFileSync(env('DIAN_CERT_PEM'))
  })

  const documentKey = env('DIAN_DOC_KEY')
  const res = await client.getXmlByDocumentKey({ documentKey })

  if (!res.ok) {
    console.error('SOAP Fault:', res.fault)
    process.exit(1)
  }

  console.log('StatusCode:', res.statusCode)
  console.log('Archivo interno:', res.xmlFileName)

  if (!res.xml) {
    console.error('No se recibio XML.', res.xmlError || '', res.errorMessages || '')
    process.exit(1)
  }

  const outPath = process.argv[2]
  if (outPath) {
    fs.writeFileSync(outPath, res.xml)
    console.log('XML guardado en', outPath, '(' + res.xml.length + ' bytes)')
  } else {
    console.log('\n' + res.xml.slice(0, 800) + (res.xml.length > 800 ? '\n...[truncado]' : ''))
  }
}

function env (name) {
  const v = process.env[name]
  if (!v) {
    console.error('Falta la variable de entorno ' + name)
    process.exit(1)
  }
  return v
}

main().catch((e) => {
  console.error('Error:', e.message)
  process.exit(1)
})
