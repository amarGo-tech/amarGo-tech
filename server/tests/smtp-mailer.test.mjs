import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import tls from "node:tls";
import { test } from "node:test";
import { sendMail } from "../src/platform/email/smtp-mailer.js";

// Exercise the real SMTP conversation without external mail or credentials.
async function smtpScenario(t, { acceptance = "250 queued\r\n", close = false } = {}) {
  const originalConnect = tls.connect;
  const originalEnv = { ...process.env };
  Object.assign(process.env, {
    SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_SECURE: "true",
    SMTP_USER: "sender@example.test", SMTP_PASS: "test-password", RESEND_API_KEY: "", BREVO_API_KEY: "",
  });
  t.after(() => {
    tls.connect = originalConnect;
    process.env = originalEnv;
  });
  const socket = new EventEmitter();
  const writes = [];
  socket.setTimeout = () => socket;
  socket.destroy = () => { socket.destroyed = true; };
  socket.write = (line) => {
    writes.push(line);
    let response = "250 OK\r\n";
    if (line.startsWith("AUTH LOGIN")) response = "334 Username\r\n";
    if (line.startsWith(Buffer.from("sender@example.test").toString("base64"))) response = "334 Password\r\n";
    if (line.startsWith(Buffer.from("test-password").toString("base64"))) response = "235 Authenticated\r\n";
    if (line === "DATA\r\n") response = "354 Send message\r\n";
    if (line.startsWith("From:")) {
      if (close) { socket.emit("close"); return; }
      response = acceptance;
    }
    if (line === "QUIT\r\n") response = "221 Bye\r\n";
    // A complete response line must be received before the next command.
    socket.emit("data", Buffer.from(response.slice(0, -2)));
    queueMicrotask(() => socket.emit("data", Buffer.from("\r\n")));
  };
  tls.connect = () => {
    queueMicrotask(() => {
      socket.emit("secureConnect");
      socket.emit("data", Buffer.from("220 Ready\r\n"));
    });
    return socket;
  };
  const sent = await sendMail({ to: "recipient@example.test", subject: "Test", text: "First\n.\nLast" });
  return { sent, socket, writes };
}

test("SMTP waits for complete replies and escapes message terminators", async (t) => {
  const { sent, socket, writes } = await smtpScenario(t);
  assert.equal(sent, true);
  assert.ok(writes.find((line) => line.startsWith("From:")).includes("First\r\n..\r\nLast\r\n.\r\n"));
  assert.equal(socket.destroyed, true);
});

test("SMTP message rejection is reported as failure", async (t) => {
  const { sent, socket } = await smtpScenario(t, { acceptance: "550 Message rejected\r\n" });
  assert.equal(sent, false);
  assert.equal(socket.destroyed, true);
});

test("SMTP disconnect while accepting the message is reported as failure", async (t) => {
  const { sent, socket } = await smtpScenario(t, { close: true });
  assert.equal(sent, false);
  assert.equal(socket.destroyed, true);
});
