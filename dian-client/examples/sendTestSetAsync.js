'use strict'

/**
 * Ejemplo: envio del set de pruebas de habilitacion (SendTestSetAsync).
 *
 * Uso:
 *   node examples/sendTestSetAsync.js
 *
 * Requiere las variables de entorno:
 *   DIAN_KEY_PEM   -> ruta al archivo key.pem (clave privada)
 *   DIAN_CERT_PEM  -> ruta al archivo cert.pem (certificado)
 *   DIAN_TEST_SET_ID -> el TestSetId entregado por la DIAN
 *   DIAN_XML       -> ruta al XML UBL ya firmado (XAdES)
 *   DIAN_FILENAME  -> nombre logico del ZIP (ej. fAB12345678.zip)
 */

const fs = require('fs')
const { DianClient } = require('../src')

async function main () {
  const client = new DianClient({
    environment: 'habilitacion',
    privateKeyPem: fs.readFileSync(env('DIAN_KEY_PEM')),
    certificatePem: fs.readFileSync(env('DIAN_CERT_PEM'))
  })

  const signedXml = fs.readFileSync(env('DIAN_XML'))
  const fileName = process.env.DIAN_FILENAME || 'fAB00000001.zip'
  const testSetId = env('DIAN_TEST_SET_ID')

  console.log('Enviando set de pruebas a habilitacion...')
  const res = await client.sendTestSetAsync({ fileName, signedXml, testSetId })

  if (!res.ok) {
    console.error('SOAP Fault:', res.fault)
    process.exit(1)
  }
  console.log('IsValid:', res.isValid)
  console.log('StatusCode:', res.statusCode)
  console.log('StatusMessage:', res.statusMessage || res.statusDescription)
  console.log('TrackId/ZipKey:', res.trackId)
  if (res.errorMessages && res.errorMessages.length) {
    console.log('Mensajes:', res.errorMessages)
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
