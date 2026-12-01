import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import axios from 'axios';
import './Auth.css';

const localizeForgotMessage = (raw) => {
    if (!raw || typeof raw !== 'string') {
        return 'Bu e-posta adresine kayıtlı bir hesap varsa şifre sıfırlama kodu gönderildi.';
    }
    const lower = raw.toLowerCase();
    if (lower.includes('reset code has been sent') || lower.includes('if an account exists')) {
        return 'Bu e-posta adresine kayıtlı bir hesap varsa şifre sıfırlama kodu gönderildi.';
    }
    if (lower.includes('error sending email')) {
        return 'E-posta gönderilirken bir sorun oluştu. Lütfen biraz sonra tekrar deneyin.';
    }
    if (lower.includes('server error')) {
        return 'Sunucu hatası oluştu. Lütfen tekrar deneyin.';
    }
    if (lower.includes('valid email') || lower.includes('invalid email')) {
        return 'Lütfen geçerli bir e-posta adresi girin.';
    }
    if (lower.includes('too many')) {
        return 'Çok fazla şifre sıfırlama isteği gönderdiniz. Lütfen 1 saat sonra tekrar deneyin.';
    }
    return raw;
};

const ForgotPassword = () => {
    const [email, setEmail] = useState('');
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setMessage('');
        setError('');
        setLoading(true);

        try {
            const response = await axios.post('/api/auth/forgot-password', { email: email.trim() });
            setMessage(localizeForgotMessage(response.data?.message));
        } catch (err) {
            const rawErr = err.response?.data?.errors?.[0]?.message || err.response?.data?.message;
            setError(rawErr ? localizeForgotMessage(rawErr) : 'Bir hata oluştu. Lütfen tekrar deneyin.');
        } finally {
            setLoading(false);
        }
    };

    // Disable body scroll when component mounts
    useEffect(() => {
        document.body.style.overflow = 'hidden';
        document.documentElement.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
        };
    }, []);

    return (
        <div className="auth-container">
            <div className="auth-card fade-in">
                <div className="auth-logo">
                    <img
                        src="/oxypace-text-logo1.webp"
                        alt="Oxypace"
                        className="logo-text"
                        width="156"
                        height="36"
                        decoding="async"
                    />
                </div>

                <div className="auth-header">
                    <h1>{message ? 'Sıfırlama Kodu Gönderildi' : 'Şifrenizi mi Unuttunuz?'}</h1>
                    <p>
                        {message
                            ? 'E-posta adresinize gönderilen 6 haneli kodla şifrenizi yenileyebilirsiniz.'
                            : 'E-posta adresinizi girin, size bir sıfırlama kodu gönderelim.'}
                    </p>
                </div>

                {message ? (
                    <div className="auth-success-panel">
                        <div className="auth-success-icon" aria-hidden="true">
                            <MailCheck size={22} />
                        </div>
                        <div className="success-message">{message}</div>
                        <p className="auth-success-hint">
                            Gelen kutunuzu ve gereksiz (spam) klasörünü kontrol edin. Kod 15 dakika boyunca geçerlidir.
                        </p>
                        <Link
                            to="/reset-password"
                            state={{ email: email.trim() }}
                            className="btn btn-primary"
                        >
                            Kodu Gir ve Şifreyi Sıfırla
                        </Link>
                        <button
                            type="button"
                            className="auth-secondary-btn"
                            onClick={() => {
                                setMessage('');
                                setError('');
                            }}
                        >
                            Farklı E-posta ile Tekrar Dene
                        </button>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="auth-form">
                        <div className="form-group">
                            <label htmlFor="email">E-posta Adresi</label>
                            <input
                                type="email"
                                id="email"
                                placeholder="ornek@email.com"
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                required
                            />
                        </div>

                        {error && <div className="error-message">{error}</div>}

                        <button type="submit" className="btn btn-primary" disabled={loading}>
                            {loading ? 'Gönderiliyor...' : 'Sıfırlama Kodu Gönder'}
                        </button>
                    </form>
                )}

                <div className="auth-footer">
                    <Link to="/login" className="auth-link">
                        Giriş Yap'a Dön
                    </Link>
                </div>
            </div>
        </div>
    );
};

export default ForgotPassword;
