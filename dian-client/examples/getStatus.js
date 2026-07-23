'use strict'

/**
 * Ejemplo: consulta del estado de un documento (GetStatus).
 *
 * Uso:
 *   DIAN_KEY_PEM=key.pem DIAN_CERT_PEM=cert.pem DIAN_TRACK_ID=<cufe> \
 *     node examples/getStatus.js
 */

const fs = require('fs')
const { DianClient } = require('../src')

async function main () {
  const client = new DianClient({
    environment: 'habilitacion',
    privateKeyPem: fs.readFileSync(env('DIAN_KEY_PEM')),
    certificatePem: fs.readFileSync(env('DIAN_CERT_PEM'))
  })

  const trackId = env('DIAN_TRACK_ID')
  const res = await client.getStatus({ trackId })

  if (!res.ok) {
    console.error('SOAP Fault:', res.fault)
    process.exit(1)
  }
  console.log('IsValid:', res.isValid)
  console.log('StatusCode:', res.statusCode)
  console.log('StatusDescription:', res.statusDescription)
  console.log('Mensajes:', res.errorMessages)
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
