let transport;
let sender;

export function configureMail(mailer, from) {
  transport = mailer;
  sender = from;
}

export async function sendNotificationEmail({ to, subject }) {
  if (!transport || !sender || !to) return false;
  await transport.sendMail({
    from: sender,
    to,
    subject,
    text: `${subject}\n\nOpen the Client Management Portal to review this notification.`,
  });
  return true;
}
