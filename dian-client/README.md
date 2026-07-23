# dian-client

Cliente **Node.js** para consumir los servicios SOAP de facturación electrónica
de la **DIAN** (Colombia): `WcfDianCustomerServices`.

Se encarga de las dos partes que dependen del transporte:

1. **Firma WS-Security** del mensaje SOAP (Timestamp + Body, con
   `BinarySecurityToken`, canonicalización exclusiva `exc-c14n`, digest SHA-256 y
   firma RSA-SHA256).
2. **Empaquetado ZIP + base64** del documento UBL para el campo `contentFile`.

> ⚠️ **Alcance.** Este cliente **no firma el documento UBL (XAdES)** ni genera el
> XML de la factura. Recibe un XML UBL **ya firmado** y lo transmite. La
> construcción y firma XAdES del documento dependen de tu política de firma y
> del anexo técnico vigente de la DIAN.

## Servicios y ambientes

| Ambiente     | Endpoint                                                        |
|--------------|----------------------------------------------------------------|
| Habilitación | `https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc`      |
| Producción   | `https://vpfe.dian.gov.co/WcfDianCustomerServices.svc`          |

WSDL de habilitación: `https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc?wsdl`

Operaciones expuestas por el cliente:

| Método                | Operación DIAN       | Uso                                         |
|-----------------------|----------------------|---------------------------------------------|
| `sendTestSetAsync()`  | `SendTestSetAsync`   | Set de pruebas durante la habilitación      |
| `sendBillSync()`      | `SendBillSync`       | Envío síncrono (respuesta inmediata)        |
| `sendBillAsync()`     | `SendBillAsync`      | Envío asíncrono (devuelve TrackId/ZipKey)   |
| `getStatus()`         | `GetStatus`          | Consulta de estado por CUFE/CUDE            |
| `getStatusZip()`      | `GetStatusZip`       | Estado + ApplicationResponse (ZIP base64)   |
| `getXmlByDocumentKey()` | `GetXmlByDocumentKey` | Descarga el XML de un documento por su clave |

## Instalación

```bash
cd dian-client
npm install
```

## Certificado

La firma requiere la **clave privada** y el **certificado** en formato **PEM**.
Si tienes un `.p12`/`.pfx`, conviértelo con OpenSSL:

```bash
openssl pkcs12 -in cert.pfx -nocerts -nodes  -out key.pem   # clave privada
openssl pkcs12 -in cert.pfx -clcerts -nokeys -out cert.pem  # certificado
```

## Uso

```js
const fs = require('fs')
const { DianClient } = require('./src')

const client = new DianClient({
  environment: 'habilitacion',            // o 'produccion', o una URL
  privateKeyPem: fs.readFileSync('key.pem'),
  certificatePem: fs.readFileSync('cert.pem')
})

// XML UBL ya firmado (XAdES)
const signedXml = fs.readFileSync('factura-firmada.xml')

const res = await client.sendBillSync({
  fileName: 'fAB00000001.zip',
  signedXml
})

console.log(res.isValid, res.statusCode, res.statusMessage)
```

Respuesta normalizada (`parseDianResponse`):

```js
{
  ok: true,                 // false si hubo soap:Fault (ver res.fault)
  isValid: true,
  statusCode: '00',
  statusDescription: 'Procesado Correctamente',
  statusMessage: '...',
  errorMessages: [ ... ],   // <string> de la lista de errores/observaciones
  xmlDocumentKey: '...',    // CUFE/CUDE
  trackId: '...',           // ZipKey/TrackId en envíos asíncronos
  raw: '<soap:Envelope>...' // respuesta cruda por si necesitas más campos
}
```

### Ejemplos ejecutables

```bash
# Set de pruebas de habilitación
DIAN_KEY_PEM=key.pem DIAN_CERT_PEM=cert.pem \
DIAN_XML=factura-firmada.xml DIAN_TEST_SET_ID=<id> DIAN_FILENAME=fAB00000001.zip \
  node examples/sendTestSetAsync.js

# Consulta de estado
DIAN_KEY_PEM=key.pem DIAN_CERT_PEM=cert.pem DIAN_TRACK_ID=<cufe> \
  node examples/getStatus.js

# Descargar el XML de un documento por su clave (CUFE/CUDE)
DIAN_KEY_PEM=key.pem DIAN_CERT_PEM=cert.pem DIAN_DOC_KEY=<cufe> \
  node examples/getXmlByDocumentKey.js salida.xml
```

### GetXmlByDocumentKey

La DIAN devuelve el XML del documento **empaquetado en un ZIP y en base64**
(campo `XmlBase64Bytes`). El método lo decodifica automáticamente y añade a la
respuesta:

```js
const res = await client.getXmlByDocumentKey({ documentKey: '<cufe>' })
res.xmlFileName  // nombre del XML dentro del ZIP
res.xml          // contenido del XML como string (null si no vino / falló)
res.xmlError     // mensaje si el ZIP no se pudo decodificar
```

Si algún ambiente devuelve el XML en base64 **sin** empaquetar en ZIP, el método
lo detecta y lo decodifica igual (con `xmlFileName = null`).

## Estructura

```
dian-client/
├── src/
│   ├── index.js          # punto de entrada
│   ├── DianClient.js      # cliente: operaciones + transporte HTTPS
│   ├── wsSecurity.js      # firma WS-Security del sobre SOAP
│   ├── zip.js             # escritor ZIP en Node puro (sin dependencias)
│   └── parseResponse.js   # parseo de la respuesta SOAP
├── examples/
│   ├── sendTestSetAsync.js
│   ├── getStatus.js
│   └── getXmlByDocumentKey.js
└── test/
    └── zip.test.js        # prueba local del ZIP (sin red ni certificado)
```

## Pruebas

```bash
npm test    # valida el escritor ZIP (CRC-32, estructura, unzip del sistema)
```

## Notas

- **SOAP 1.2**: la acción viaja en el `Content-Type`
  (`application/soap+xml; charset=utf-8; action="..."`), no en un header
  `SOAPAction` aparte.
- El nombre interno del XML dentro del ZIP se deriva del `fileName`
  reemplazando `.zip` por `.xml`.
- La única dependencia externa es [`xml-crypto`](https://www.npmjs.com/package/xml-crypto)
  (que arrastra `@xmldom/xmldom`) para la firma XMLDSig. El ZIP, el transporte y
  el parseo usan solo módulos nativos de Node.

## Dependencia

- `xml-crypto` ^6 — firma y canonicalización XML (XMLDSig).
