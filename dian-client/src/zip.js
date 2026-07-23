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

/**
 * Lee el primer archivo de un ZIP (el caso de la DIAN: un unico XML dentro).
 * Localiza la entrada via el directorio central para ser robusto ante
 * descriptores de datos, y soporta los metodos STORE (0) y DEFLATE (8).
 *
 * @param {Buffer} buf  Contenido binario del archivo ZIP.
 * @returns {{ fileName: string, content: Buffer }}
 */
function unzipFirstFile (buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf)

  // Localizamos el registro de fin del directorio central (EOCD) desde el final.
  let eocd = -1
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('ZIP invalido: no se encontro el EOCD.')

  const totalEntries = buf.readUInt16LE(eocd + 10)
  if (totalEntries < 1) throw new Error('ZIP vacio: no contiene archivos.')
  const cdOffset = buf.readUInt32LE(eocd + 16)

  // Primera entrada del directorio central.
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) {
    throw new Error('ZIP invalido: encabezado del directorio central incorrecto.')
  }
  const method = buf.readUInt16LE(cdOffset + 10)
  const compSize = buf.readUInt32LE(cdOffset + 20)
  const cdNameLen = buf.readUInt16LE(cdOffset + 28)
  const localOffset = buf.readUInt32LE(cdOffset + 42)
  const fileName = buf.toString('utf8', cdOffset + 46, cdOffset + 46 + cdNameLen)

  // Encabezado local para ubicar el inicio de los datos comprimidos.
  if (buf.readUInt32LE(localOffset) !== 0x04034b50) {
    throw new Error('ZIP invalido: encabezado local incorrecto.')
  }
  const localNameLen = buf.readUInt16LE(localOffset + 26)
  const localExtraLen = buf.readUInt16LE(localOffset + 28)
  const dataStart = localOffset + 30 + localNameLen + localExtraLen
  const comp = buf.subarray(dataStart, dataStart + compSize)

  let content
  if (method === 0) {
    content = Buffer.from(comp)
  } else if (method === 8) {
    content = zlib.inflateRawSync(comp)
  } else {
    throw new Error('Metodo de compresion ZIP no soportado: ' + method)
  }
  return { fileName, content }
}

/**
 * Decodifica un ZIP en base64 y devuelve el contenido del primer archivo
 * como texto UTF-8 (util para el XML que retorna GetXmlByDocumentKey).
 *
 * @param {string} base64  ZIP codificado en base64.
 * @returns {{ fileName: string, xml: string }}
 */
function unzipBase64ToXml (base64) {
  const { fileName, content } = unzipFirstFile(Buffer.from(base64, 'base64'))
  return { fileName, xml: content.toString('utf8') }
}

module.exports = {
  zipSingleFile,
  zipToBase64,
  unzipFirstFile,
  unzipBase64ToXml,
  crc32
}
