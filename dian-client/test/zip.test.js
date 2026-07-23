'use strict'

/**
 * Prueba del escritor ZIP contra `unzip` del sistema (si esta disponible) y
 * verificacion del CRC. No requiere red ni certificado.
 */

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
const zlib = require('zlib')

const { zipSingleFile, unzipFirstFile, unzipBase64ToXml, zipToBase64, crc32 } = require('../src/zip')

function test (name, fn) {
  try {
    fn()
    console.log('  ok - ' + name)
  } catch (e) {
    console.error('  FALLA - ' + name)
    console.error('    ' + e.message)
    process.exitCode = 1
  }
}

console.log('zip.js')

// CRC-32 de "123456789" es 0xCBF43926 (vector de prueba estandar).
test('CRC-32 vector estandar', () => {
  assert.strictEqual(crc32(Buffer.from('123456789')), 0xcbf43926)
})

test('estructura ZIP: firmas presentes', () => {
  const buf = zipSingleFile('a.xml', 'hola mundo')
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50, 'firma local file header')
  // El registro EOCD termina el archivo (22 bytes) con su firma.
  assert.strictEqual(buf.readUInt32LE(buf.length - 22), 0x06054b50, 'firma EOCD')
})

test('el contenido DEFLATE se descomprime correctamente', () => {
  const original = 'contenido de la factura UBL <cbc:ID>123</cbc:ID>'
  const buf = zipSingleFile('fac.xml', original)
  // Local header (30) + nombre (7 "fac.xml") = 37, luego los datos comprimidos.
  const nameLen = buf.readUInt16LE(26)
  const compSize = buf.readUInt32LE(18)
  const start = 30 + nameLen
  const comp = buf.subarray(start, start + compSize)
  const out = zlib.inflateRawSync(comp).toString('utf8')
  assert.strictEqual(out, original)
})

test('unzip del sistema puede extraerlo (si esta disponible)', () => {
  let hasUnzip = true
  try {
    execSync('which unzip', { stdio: 'ignore' })
  } catch (_) {
    hasUnzip = false
  }
  if (!hasUnzip) {
    console.log('    (unzip no disponible; se omite)')
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ziptest-'))
  const zipPath = path.join(dir, 'out.zip')
  const original = 'factura de prueba'
  fs.writeFileSync(zipPath, zipSingleFile('doc.xml', original))
  const listed = execSync('unzip -l ' + zipPath, { encoding: 'utf8' })
  assert.ok(listed.includes('doc.xml'), 'unzip lista el archivo interno')
  const content = execSync('unzip -p ' + zipPath, { encoding: 'utf8' })
  assert.strictEqual(content, original, 'unzip extrae el contenido correcto')
})

test('ida y vuelta: unzipFirstFile recupera el contenido y el nombre', () => {
  const original = '<Invoice xmlns="urn:oasis"><cbc:ID>FA-900</cbc:ID></Invoice>'
  const buf = zipSingleFile('fEA900.xml', original)
  const { fileName, content } = unzipFirstFile(buf)
  assert.strictEqual(fileName, 'fEA900.xml')
  assert.strictEqual(content.toString('utf8'), original)
})

test('unzipBase64ToXml decodifica el ZIP en base64 (caso GetXmlByDocumentKey)', () => {
  const original = '<AttachedDocument><cbc:ID>1</cbc:ID></AttachedDocument>'
  const b64 = zipToBase64('doc.xml', original)
  const { fileName, xml } = unzipBase64ToXml(b64)
  assert.strictEqual(fileName, 'doc.xml')
  assert.strictEqual(xml, original)
})

test('unzipFirstFile falla claro ante datos que no son ZIP', () => {
  assert.throws(() => unzipFirstFile(Buffer.from('esto no es un zip')), /ZIP invalido/)
})

if (!process.exitCode) console.log('\nTodas las pruebas pasaron.')
