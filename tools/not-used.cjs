// Stands in for `unzipper` in our bundles: exceljs loads it for its streaming reader, which we never use, and one of its
// dependencies (buffers) comes without a licence.
module.exports = {};
