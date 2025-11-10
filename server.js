import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import fs from "fs";
import path from "path";
import mysql from "mysql2/promise";

// ======== CONFIGURAÇÃO ========
const ATTACHMENTS_DIR = "./attachments";
if (!fs.existsSync(ATTACHMENTS_DIR)) fs.mkdirSync(ATTACHMENTS_DIR);

// ======== CONFIGURAÇÃO DO BANCO DE DADOS ========
const DB_CONFIG = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'alertasaude-smtp',
  port: process.env.DB_PORT || 3306
};

// ======== BANCO DE DADOS ========
const db = await mysql.createConnection(DB_CONFIG);

// Criar tabelas se não existirem
await db.execute(`
  CREATE TABLE IF NOT EXISTS emails (
    id INT AUTO_INCREMENT PRIMARY KEY,
    sender TEXT,
    recipient TEXT,
    subject TEXT,
    body TEXT,
    date DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

await db.execute(`
  CREATE TABLE IF NOT EXISTS attachments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email_id INT,
    filename TEXT,
    mime_type TEXT,
    size INT,
    path TEXT,
    FOREIGN KEY(email_id) REFERENCES emails(id)
  )
`);

// ======== SERVIDOR SMTP ========
const server = new SMTPServer({
  authOptional: true,
  onData(stream, session, callback) {
    simpleParser(stream)
      .then(async (parsed) => {
        const sender = parsed.from?.text || "desconhecido";
        const recipient = parsed.to?.text || "desconhecido";
        const subject = parsed.subject || "(sem assunto)";
        const body = parsed.text || "";
        const html = parsed.html || "";

        // Salva o email
        const [result] = await db.execute(
          "INSERT INTO emails (sender, recipient, subject, body, html) VALUES (?, ?, ?, ?, ?)",
          [sender, recipient, subject, body, html]
        );
        const emailId = result.insertId;

        // Salva anexos (se houver)
        if (parsed.attachments?.length) {
          for (const att of parsed.attachments) {
            const filePath = path.join(
              ATTACHMENTS_DIR,
              `${Date.now()}_${att.filename}`
            );
            fs.writeFileSync(filePath, att.content); // salva em disco

            await db.execute(
              "INSERT INTO attachments (email_id, filename, mime_type, size, path) VALUES (?, ?, ?, ?, ?)",
              [emailId, att.filename, att.contentType, att.size, filePath]
            );

            console.log(`📎 Anexo salvo: ${att.filename} (${att.size} bytes)`);
          }
        }

        console.log(`📨 Email recebido de ${sender} → ${recipient}: ${subject}`);
        callback();
      })
      .catch((err) => {
        console.error("Erro ao processar e-mail:", err);
        callback(err);
      });
  },
  disabledCommands: ["STARTTLS", "AUTH"],
});

// ======== INICIAR SERVIDOR ========
const PORT = 2525;
server.listen(PORT, () => {
  console.log(`🚀 Servidor SMTP ouvindo na porta ${PORT}`);
});
