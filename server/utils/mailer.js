require('dotenv').config(); // Charge le fichier .env
const nodemailer = require('nodemailer');

const SMTP_CONFIGURED = !!process.env.SMTP_HOST;

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: process.env.SMTP_PORT == 465, // true pour le port 465
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});

// Vérification au démarrage (seulement si un SMTP est configuré)
if (SMTP_CONFIGURED) {
    transporter.verify((error, success) => {
        if (error) console.error("⚠️ Erreur de connexion au serveur mail :", error.message);
        else console.log("✅ Serveur mail prêt à envoyer des messages !");
    });
} else {
    console.log("ℹ️  SMTP non configuré — les e-mails ne seront pas envoyés.");
}

const sendMail = async (to, subject, htmlContent) => {
    if (!to || !SMTP_CONFIGURED) return;

    try {
        await transporter.sendMail({
            from: process.env.MAIL_FROM,
            to: to,
            subject: subject,
            html: htmlContent
        });
        console.log(`📧 E-mail envoyé avec succès à ${to}`);
    } catch (error) {
        console.error(`❌ Échec de l'envoi de l'e-mail à ${to}:`, error.message);
    }
};

module.exports = { sendMail };