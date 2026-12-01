import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import axios from 'axios';
import './Auth.css';

const localizeResetMessage = (raw) => {
    if (!raw || typeof raw !== 'string') {
        return 'Bir hata oluştu. Lütfen tekrar deneyin.';
    }
    const lower = raw.toLowerCase();
    if (lower.includes('provide all fields')) {
        return 'Lütfen tüm alanları eksiksiz doldurun.';
    }
    if (lower.includes('invalid or expired reset code')) {
        return 'Sıfırlama kodu geçersiz veya süresi dolmuş.';
    }
    if (lower.includes('password must be at least')) {
        return 'Şifre en az 8 karakter olmalıdır.';
    }
    if (lower.includes('password has been reset successfully')) {
        return 'Şifreniz başarıyla sıfırlandı! Giriş sayfasına yönlendiriliyorsunuz...';
    }
    if (lower.includes('server error')) {
        return 'Sunucu hatası oluştu. Lütfen tekrar deneyin.';
    }
    if (lower.includes('too many')) {
        return 'Çok fazla deneme yaptınız. Lütfen bir süre sonra tekrar deneyin.';
    }
    return raw;
};

const ResetPassword = () => {
    const location = useLocation();
    const initialEmail = typeof location.state?.email === 'string' ? location.state.email : '';

    const [formData, setFormData] = useState({
        email: initialEmail,
        code: '',
        newPassword: '',
        confirmPassword: '',
    });
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();

    const handleChange = (e) => {
        const { name, value } = e.target;
        if (name === 'code') {
            setFormData({ ...formData, code: value.replace(/\s+/g, '').slice(0, 6) });
            return;
        }
        setFormData({ ...formData, [name]: value });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setMessage('');
        setError('');

        if (formData.newPassword.length < 8) {
            setError('Şifre en az 8 karakter olmalıdır.');
            return;
        }

        if (!/[A-Z]/.test(formData.newPassword)) {
            setError('Şifre en az bir büyük harf içermelidir (A-Z).');
            return;
        }

        if (!/[a-z]/.test(formData.newPassword)) {
            setError('Şifre en az bir küçük harf içermelidir (a-z).');
            return;
        }

        if (!/[0-9]/.test(formData.newPassword)) {
            setError('Şifre en az bir rakam içermelidir (0-9).');
            return;
        }

        if (formData.newPassword !== formData.confirmPassword) {
            setError('Şifreler eşleşmiyor.');
            return;
        }

        setLoading(true);

        try {
            await axios.post('/api/auth/reset-password', {
                email: formData.email.trim(),
                code: formData.code.trim(),
                newPassword: formData.newPassword,
            });
            setMessage('Şifreniz başarıyla sıfırlandı! Giriş sayfasına yönlendiriliyorsunuz...');
            setTimeout(() => {
                navigate('/login', { replace: true });
            }, 2500);
        } catch (err) {
            const rawErr = err.response?.data?.errors?.[0]?.message || err.response?.data?.message;
            setError(localizeResetMessage(rawErr));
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
                    <h1>Şifre Sıfırlama</h1>
                    <p>E-postanıza gelen 6 haneli kodu ve yeni şifrenizi girin.</p>
                </div>

                <form onSubmit={handleSubmit} className="auth-form">
                    <div className="form-group">
                        <label htmlFor="email">E-posta Adresi</label>
                        <input
                            type="email"
                            id="email"
                            name="email"
                            placeholder="ornek@email.com"
                            autoComplete="email"
                            value={formData.email}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label htmlFor="code">Sıfırlama Kodu</label>
                        <input
                            type="text"
                            id="code"
                            name="code"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            placeholder="6 haneli kod"
                            value={formData.code}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label htmlFor="newPassword">Yeni Şifre</label>
                        <div className="password-input-wrapper">
                            <input
                                type={showNewPassword ? 'text' : 'password'}
                                id="newPassword"
                                name="newPassword"
                                autoComplete="new-password"
                                placeholder="En az 8 karakter (A-z, 0-9)"
                                value={formData.newPassword}
                                onChange={handleChange}
                                required
                            />
                            <button
                                type="button"
                                className="password-toggle-btn"
                                onClick={() => setShowNewPassword((v) => !v)}
                                aria-label={showNewPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                            >
                                {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>
                        </div>
                    </div>

                    <div className="form-group">
                        <label htmlFor="confirmPassword">Yeni Şifre (Tekrar)</label>
                        <div className="password-input-wrapper">
                            <input
                                type={showConfirmPassword ? 'text' : 'password'}
                                id="confirmPassword"
                                name="confirmPassword"
                                autoComplete="new-password"
                                placeholder="Şifreyi tekrar girin"
                                value={formData.confirmPassword}
                                onChange={handleChange}
                                required
                            />
                            <button
                                type="button"
                                className="password-toggle-btn"
                                onClick={() => setShowConfirmPassword((v) => !v)}
                                aria-label={showConfirmPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                            >
                                {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>
                        </div>
                    </div>

                    {error && <div className="error-message">{error}</div>}
                    {message && <div className="success-message">{message}</div>}

                    <button type="submit" className="btn btn-primary" disabled={loading}>
                        {loading ? 'Sıfırlanıyor...' : 'Şifreyi Güncelle'}
                    </button>
                </form>

                <div className="auth-footer">
                    <Link to="/login" className="auth-link">
                        Giriş Yap'a Dön
                    </Link>
                </div>
            </div>
        </div>
    );
};

export default ResetPassword;
