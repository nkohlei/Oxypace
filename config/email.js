import nodemailer from 'nodemailer';
import APP_VERSION_CONFIG from './appVersion.js';
import { isInternalTestEmail } from '../utils/emailVerifier.js';

const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: process.env.EMAIL_PORT,
    secure: false,
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASSWORD,
    },
});

export const sendVerificationEmail = async (email, username, token) => {
    if (isInternalTestEmail(email)) return;
    const verificationUrl = `${process.env.CLIENT_URL}/verify-email?token=${token}`;

    const mailOptions = {
        from: process.env.EMAIL_FROM,
        to: email,
        subject: '✨ Verify Your GlobalMessage Account',
        html: `
      <div style="font-family: 'Inter', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 16px;">
        <div style="background: white; padding: 40px; border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,0.1);">
          <h1 style="color: #667eea; margin-bottom: 20px; font-size: 28px;">Welcome to GlobalMessage! 🎉</h1>
          <p style="color: #333; font-size: 16px; line-height: 1.6;">Hi <strong>${username}</strong>,</p>
          <p style="color: #555; font-size: 16px; line-height: 1.6;">
            Thank you for joining GlobalMessage! To complete your registration and start connecting with others, please verify your email address.
          </p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${verificationUrl}" style="display: inline-block; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 16px; box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);">
              Verify Email Address
            </a>
          </div>
          <p style="color: #777; font-size: 14px; line-height: 1.6;">
            Or copy and paste this link into your browser:<br>
            <a href="${verificationUrl}" style="color: #667eea; word-break: break-all;">${verificationUrl}</a>
          </p>
          <p style="color: #999; font-size: 13px; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
            If you didn't create this account, please ignore this email.
          </p>
        </div>
      </div>
    `,
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`✅ Verification email sent to ${email}`);
    } catch (error) {
        console.error(`❌ Email sending failed: ${error.message}`);
        throw new Error('Failed to send verification email');
    }
};

export const sendPasswordResetEmail = async (email, username, code) => {
    if (isInternalTestEmail(email)) return;
    const mailOptions = {
        from: process.env.EMAIL_FROM,
        to: email,
        subject: '🔒 Şifre Sıfırlama Kodu - Oxypace',
        html: `
      <div style="font-family: 'Inter', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; background: #f8f9fa; border-radius: 16px;">
        <div style="background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.05); text-align: center;">
          <h1 style="color: #333; margin-bottom: 20px; font-size: 24px;">Şifre Sıfırlama İsteği</h1>
          <p style="color: #666; font-size: 16px; line-height: 1.6;">Merhaba <strong>${username}</strong>,</p>
          <p style="color: #666; font-size: 16px; line-height: 1.6;">
            Hesabınız için şifre sıfırlama talebi aldık. Şifrenizi sıfırlamak için aşağıdaki kodu kullanın:
          </p>
          
          <div style="margin: 30px 0;">
            <span style="display: inline-block; background: #eee; color: #333; padding: 15px 30px; border-radius: 8px; font-weight: 700; font-size: 32px; letter-spacing: 5px;">
              ${code}
            </span>
          </div>

          <p style="color: #888; font-size: 14px; margin-top: 20px;">
            Bu kod 15 dakika boyunca geçerlidir.
          </p>
          
          <p style="color: #999; font-size: 13px; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
            Eğer bu talebi siz yapmadıysanız, bu e-postayı görmezden gelebilirsiniz.
          </p>
        </div>
      </div>
    `,
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`✅ Password reset email sent to ${email}`);
    } catch (error) {
        console.error(`❌ Email sending failed: ${error.message}`);
        throw new Error('Failed to send password reset email');
    }
};

export const sendWelcomeEmail = async (email, username) => {
    if (!email || isInternalTestEmail(email) || !process.env.EMAIL_HOST || !process.env.EMAIL_USER) {
        return;
    }

    const safeUsername = String(username || 'Oxypace Üyesi')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const appDownloadUrl = APP_VERSION_CONFIG?.downloadUrl || 'https://api.oxypace.com.tr/downloads/oxypace.apk';
    const appVersion = APP_VERSION_CONFIG?.latestVersion || '2.6.9';
    const webUrl = process.env.CLIENT_URL || 'https://oxypace.com.tr';

    const mailOptions = {
        from: process.env.EMAIL_FROM || `"Oxypace" <${process.env.EMAIL_USER}>`,
        to: email,
        subject: "Oxypace'e Hoş Geldin! Hızlı Başlangıç & Mobil Uygulama",
        html: `
      <div style="margin:0;padding:24px 12px;background-color:#09090b;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#f4f4f5;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background-color:#111114;border:1px solid #27272a;border-radius:18px;overflow:hidden;">
          <tr>
            <td style="padding:32px 32px 24px;text-align:center;background:linear-gradient(180deg,#18181d 0%,#111114 100%);border-bottom:1px solid #232329;">
              <img src="https://oxypace.com.tr/oxypace-logo-512.png" alt="Oxypace" width="56" height="56" style="display:block;margin:0 auto 14px;border-radius:14px;" />
              <h1 style="margin:0;font-size:24px;line-height:1.3;font-weight:800;color:#ffffff;letter-spacing:-0.02em;">
                Oxypace'e Hoş Geldin, ${safeUsername}!
              </h1>
              <p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:#a1a1aa;">
                Hesabın hazır. Topluluk portalları, anlık mesajlaşma ve canlı odalar seni bekliyor.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 32px 10px;">
              <p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#e4e4e7;">
                Oxypace'te hızlıca başlaman için bilmen gereken temel noktalar:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom:22px;">
                <tr>
                  <td style="padding:12px 14px;background-color:#18181c;border:1px solid #27272a;border-radius:12px;">
                    <div style="font-size:14px;font-weight:700;color:#ffffff;margin-bottom:4px;">1. Portalları Keşfet</div>
                    <div style="font-size:13px;line-height:1.55;color:#a1a1aa;">
                      Sol menüdeki <strong>Keşfet</strong> butonundan ilgi alanına göre topluluk portallarına katılabilir veya kendi portalını kurabilirsin.
                    </div>
                  </td>
                </tr>
                <tr><td style="height:10px;"></td></tr>
                <tr>
                  <td style="padding:12px 14px;background-color:#18181c;border:1px solid #27272a;border-radius:12px;">
                    <div style="font-size:14px;font-weight:700;color:#ffffff;margin-bottom:4px;">2. Mesajlaşma &amp; Canlı Odalar</div>
                    <div style="font-size:13px;line-height:1.55;color:#a1a1aa;">
                      Arkadaşlarınla birebir sohbet edebilir, portallardaki sesli ve görüntülü canlı odalara tek dokunuşla katılabilirsin.
                    </div>
                  </td>
                </tr>
                <tr><td style="height:10px;"></td></tr>
                <tr>
                  <td style="padding:12px 14px;background-color:#18181c;border:1px solid #27272a;border-radius:12px;">
                    <div style="font-size:14px;font-weight:700;color:#ffffff;margin-bottom:4px;">3. Anlık Bildirimler &amp; Akıcı Mobil Deneyim</div>
                    <div style="font-size:13px;line-height:1.55;color:#a1a1aa;">
                      Oxypace Android uygulaması ile arka planda medya oynatma, anlık push bildirimleri ve en hızlı deneyimi cebinde taşı.
                    </div>
                  </td>
                </tr>
              </table>

              <div style="text-align:center;margin:26px 0 18px;">
                <a href="${appDownloadUrl}" target="_blank" rel="noopener noreferrer"
                   style="display:inline-block;padding:14px 28px;background:linear-gradient(135deg,#ffffff 0%,#d4d4d8 100%);color:#09090b;text-decoration:none;border-radius:999px;font-size:15px;font-weight:800;letter-spacing:0.01em;box-shadow:0 6px 20px rgba(255,255,255,0.16);">
                  Oxypace Mobil Uygulamasını İndir (v${appVersion})
                </a>
              </div>

              <div style="text-align:center;margin:0 0 24px;">
                <a href="${webUrl}" target="_blank" rel="noopener noreferrer"
                   style="display:inline-block;padding:10px 22px;background-color:#202026;border:1px solid #32323c;color:#e4e4e7;text-decoration:none;border-radius:999px;font-size:13px;font-weight:600;">
                  Oxypace Web'e Git
                </a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 24px;border-top:1px solid #232329;text-align:center;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#71717a;">
                Bu e-posta yeni Oxypace hesabın oluşturulduğu için otomatik olarak gönderildi.<br/>
                © ${new Date().getFullYear()} Oxypace — Tüm hakları saklıdır.
              </p>
            </td>
          </tr>
        </table>
      </div>
    `,
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`✅ Welcome email sent to ${email}`);
    } catch (error) {
        console.warn(`⚠️ Welcome email failed for ${email}: ${error.message}`);
    }
};

export default transporter;
