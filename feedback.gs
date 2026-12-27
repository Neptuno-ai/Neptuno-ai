// Guarda en la hoja el feedback que llega desde Neptuno.
// Este archivo es una copia: el que funciona está en Google Apps Script.
function doPost(e) {
  const data = JSON.parse(e.postData.contents);
  let message = String(data.message || "").trim().slice(0, 2000);
  if (!message) return ContentService.createTextOutput("vacio");
  // Evita que un texto se ejecute como fórmula en la hoja.
  if (/^[=+\-@]/.test(message)) message = "'" + message;

  SpreadsheetApp.getActiveSpreadsheet()
    .getSheets()[0]
    .appendRow([new Date(), message]);

  return ContentService.createTextOutput("ok");
}
