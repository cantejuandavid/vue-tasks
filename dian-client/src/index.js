'use strict'

const { DianClient } = require('./DianClient')
const { buildSignedEnvelope } = require('./wsSecurity')
const { zipSingleFile, zipToBase64 } = require('./zip')
const { parseDianResponse } = require('./parseResponse')

module.exports = {
  DianClient,
  buildSignedEnvelope,
  zipSingleFile,
  zipToBase64,
  parseDianResponse
}
