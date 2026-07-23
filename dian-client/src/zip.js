'use strict'

/**
 * Escritor de archivos ZIP en Node puro (sin dependencias).
 *
 * La DIAN espera un archivo ZIP real (formato PKZIP) que contenga el documento
 * XML UBL firmado. El modulo `zlib` de Node produce gzip/deflate crudo, pero no
 * un contenedor ZIP, por eso implementamos aqui el minimo necesario:
 * un unico archivo por ZIP, con compresion DEFLATE (metodo 8).
 *
 * Referencia: APPNOTE.TXT (especificacion .ZIP de PKWARE).
 */

const zlib = require('zlib')

// Tabla CRC-32 (polinomio 0xEDB88320), calculada una sola vez.
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c
  }
  return table
})()

function crc32 (buf) {
  let crc = 0 ^ -1
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff]
  }
  return (crc ^ -1) >>> 0
}

/**
 * Crea un Buffer ZIP que contiene un unico archivo.
 *
 * @param {string} fileName  Nombre del archivo dentro del ZIP (ej. "fact.xml").
 * @param {Buffer|string} content  Contenido del archivo.
 * @returns {Buffer}  El archivo ZIP listo para enviar / codificar en base64.
 */
function zipSingleFile (fileName, content) {
  const nameBuf = Buffer.from(fileName, 'utf8')
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')

  const crc = crc32(data)
  const compressed = zlib.deflateRawSync(data)
  const method = 8 // DEFLATE

  // Encabezado local del archivo (Local File Header).
  const localHeader = Buffer.alloc(30)
  localHeader.writeUInt32LE(0x04034b50, 0) // firma
  localHeader.writeUInt16LE(20, 4) // version necesaria para extraer (2.0)
  localHeader.writeUInt16LE(0, 6) // bandera de proposito general
  localHeader.writeUInt16LE(method, 8) // metodo de compresion
  localHeader.writeUInt16LE(0, 10) // hora de modificacion
  localHeader.writeUInt16LE(0, 12) // fecha de modificacion
  localHeader.writeUInt32LE(crc, 14) // CRC-32
  localHeader.writeUInt32LE(compressed.length, 18) // tamano comprimido
  localHeader.writeUInt32LE(data.length, 22) // tamano sin comprimir
  localHeader.writeUInt16LE(nameBuf.length, 26) // longitud del nombre
  localHeader.writeUInt16LE(0, 28) // longitud del campo extra

  const localSection = Buffer.concat([localHeader, nameBuf, compressed])

  // Encabezado del directorio central (Central Directory File Header).
  const centralHeader = Buffer.alloc(46)
  centralHeader.writeUInt32LE(0x02014b50, 0) // firma
  centralHeader.writeUInt16LE(20, 4) // version que creo el archivo
  centralHeader.writeUInt16LE(20, 6) // version necesaria para extraer
  centralHeader.writeUInt16LE(0, 8) // bandera de proposito general
  centralHeader.writeUInt16LE(method, 10) // metodo de compresion
  centralHeader.writeUInt16LE(0, 12) // hora de modificacion
  centralHeader.writeUInt16LE(0, 14) // fecha de modificacion
  centralHeader.writeUInt32LE(crc, 16) // CRC-32
  centralHeader.writeUInt32LE(compressed.length, 20) // tamano comprimido
  centralHeader.writeUInt32LE(data.length, 24) // tamano sin comprimir
  centralHeader.writeUInt16LE(nameBuf.length, 28) // longitud del nombre
  centralHeader.writeUInt16LE(0, 30) // longitud del campo extra
  centralHeader.writeUInt16LE(0, 32) // longitud del comentario
  centralHeader.writeUInt16LE(0, 34) // numero de disco
  centralHeader.writeUInt16LE(0, 36) // atributos internos
  centralHeader.writeUInt32LE(0, 38) // atributos externos
  centralHeader.writeUInt32LE(0, 42) // desplazamiento del encabezado local

  const centralSection = Buffer.concat([centralHeader, nameBuf])

  // Registro de fin del directorio central (End of Central Directory).
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // firma
  eocd.writeUInt16LE(0, 4) // numero de disco
  eocd.writeUInt16LE(0, 6) // disco donde inicia el directorio central
  eocd.writeUInt16LE(1, 8) // entradas en este disco
  eocd.writeUInt16LE(1, 10) // total de entradas
  eocd.writeUInt32LE(centralSection.length, 12) // tamano del directorio central
  eocd.writeUInt32LE(localSection.length, 16) // desplazamiento del directorio central
  eocd.writeUInt16LE(0, 20) // longitud del comentario

  return Buffer.concat([localSection, centralSection, eocd])
}

/**
 * Empaqueta un XML en ZIP y lo devuelve codificado en base64,
 * tal como lo requiere el campo `contentFile` de los servicios de la DIAN.
 *
 * @param {string} fileName  Nombre del XML dentro del ZIP.
 * @param {Buffer|string} xml  Contenido del XML UBL firmado.
 * @returns {string}  ZIP en base64.
 */
function zipToBase64 (fileName, xml) {
  return zipSingleFile(fileName, xml).toString('base64')
}

module.exports = { zipSingleFile, zipToBase64, crc32 }
