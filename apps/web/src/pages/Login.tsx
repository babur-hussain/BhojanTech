import React, { useState, useRef, useEffect } from 'react';
import { signInWithPopup, RecaptchaVerifier, signInWithPhoneNumber, ConfirmationResult, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, googleProvider } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import {
  Utensils,
  Smartphone,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  Loader2,
  Receipt,
  ChefHat,
  BarChart3,
  ArrowLeft,
} from 'lucide-react';
import { OTPInput, OTPDeckStatus } from '../components/OTPInput';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  
  const [loginMethod, setLoginMethod] = useState<'phone' | 'email'>('phone');
  const [countryDial, setCountryDial] = useState('+91');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [otpStatus, setOtpStatus] = useState<OTPDeckStatus>('idle');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendLoading, setResendLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!confirmationResult || resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [confirmationResult, resendCooldown]);

  // Stable refs — survive re-renders, never touch React-owned DOM
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaWidgetIdRef = useRef<number | null>(null);

  /**
   * Robustly create the RecaptchaVerifier by manually recreating the DOM node.
   * This completely avoids React lifecycle or StrictMode issues with 'already rendered' errors.
   */
  const getVerifier = async (): Promise<RecaptchaVerifier> => {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // ignore
      }
      recaptchaVerifierRef.current = null;
      recaptchaWidgetIdRef.current = null;
    }

    // Completely remove the old container from the DOM if it exists
    const oldContainer = document.getElementById('recaptcha-container');
    if (oldContainer) {
      oldContainer.remove();
    }

    // Create a fresh container and append it to the body (outside React's control)
    const newContainer = document.createElement('div');
    newContainer.id = 'recaptcha-container';
    document.body.appendChild(newContainer);

    const verifier = new RecaptchaVerifier(auth, 'recaptcha-container', {
      size: 'invisible',
    });
    const widgetId = await verifier.render();
    recaptchaVerifierRef.current = verifier;
    recaptchaWidgetIdRef.current = widgetId;
    return verifier;
  };

  const handleGoogleSignIn = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const token = await result.user.getIdToken();
      await login(token);
      navigate('/');
    } catch (error) {
      console.error('Google sign in error', error);
      setError('Failed to sign in with Google');
    }
  };

  const mapSendOtpError = (error: any): string => {
    const errorCode = error?.code || '';
    switch (errorCode) {
      case 'auth/invalid-phone-number':
        return 'Invalid phone number. Please check and try again.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a few minutes before trying again.';
      case 'auth/invalid-app-credential':
        return 'Authentication configuration error. Please contact support.';
      case 'auth/captcha-check-failed':
        return 'reCAPTCHA verification failed. Please try again.';
      case 'auth/quota-exceeded':
        return 'SMS quota exceeded. Please try again later.';
      case 'auth/missing-phone-number':
        return 'Please enter a valid phone number.';
      case 'auth/operation-not-allowed':
        return 'Phone authentication is not enabled. Please contact support.';
      default:
        return 'Failed to send OTP. Please try again.';
    }
  };

  const requestPhoneOtp = async () => {
    const verifier = await getVerifier();
    const digits = phone.replace(/\D/g, '');
    const formattedPhone = phone.trim().startsWith('+') ? phone.trim() : `${countryDial}${digits}`;
    const result = await signInWithPhoneNumber(auth, formattedPhone, verifier);
    setConfirmationResult(result);
    setResendCooldown(30);
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await requestPhoneOtp();
    } catch (error: any) {
      console.error('Send OTP error', error);
      setError(mapSendOtpError(error));
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resendLoading || otpStatus !== 'idle') return;
    setError('');
    setResendLoading(true);

    try {
      setOtp('');
      await requestPhoneOtp();
    } catch (error: any) {
      console.error('Resend OTP error', error);
      setError(mapSendOtpError(error));
    } finally {
      setResendLoading(false);
    }
  };

  const verifyOtpCode = async (codeToVerify: string) => {
    if (!confirmationResult || otpStatus !== 'idle') return;
    if (codeToVerify.length !== 6) {
      setError('Please enter a complete 6-digit OTP');
      return;
    }

    setError('');
    setLoading(true);
    setOtpStatus('verifying');

    try {
      const [result] = await Promise.all([
        confirmationResult.confirm(codeToVerify),
        new Promise((resolve) => window.setTimeout(resolve, 680)),
      ]);
      const token = await result.user.getIdToken();
      await login(token);
      setOtpStatus('success');
      await new Promise((resolve) => window.setTimeout(resolve, 480));
      navigate('/');
    } catch (error: any) {
      console.error('Verify OTP error', error);
      setOtpStatus('error');
      const errorCode = error.code || '';
      if (errorCode === 'auth/invalid-verification-code') {
        setError('Invalid OTP. Please check and try again.');
      } else if (errorCode === 'auth/code-expired') {
        setError('OTP has expired. Please request a new one.');
      } else {
        setError('Verification failed. Please try again.');
      }

      window.setTimeout(() => {
        setOtpStatus('idle');
        if (errorCode === 'auth/code-expired') {
          setConfirmationResult(null);
          setOtp('');
        }
      }, 620);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyOtpCode(otp);
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError('Please enter both email and password');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      const token = await result.user.getIdToken();
      await login(token);
      navigate('/');
    } catch (error: any) {
      console.error('Email sign in error', error);
      const errorCode = error.code || '';
      if (errorCode === 'auth/invalid-credential' || errorCode === 'auth/user-not-found' || errorCode === 'auth/wrong-password') {
        setError('Invalid email or password.');
      } else {
        setError('Login failed. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#F5F5F7] flex items-center justify-center p-4 sm:p-6 lg:p-8 overflow-hidden">
      {/* Subtle Apple ambient mesh background accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -left-32 w-96 h-96 rounded-full bg-saffron/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-36 -right-32 w-[28rem] h-[28rem] rounded-full bg-maroon/10 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-4xl bg-white/90 backdrop-blur-2xl rounded-3xl shadow-apple-float ring-1 ring-black/[0.07] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* ── Left Brand Showcase Panel (Light Warm Cream/Saffron) ── */}
        <div className="hidden lg:flex lg:col-span-5 flex-col justify-center p-8 xl:p-10 bg-gradient-to-br from-[#FFF8F0] via-[#FFF1E0] to-[#FFE4C4] border-r border-brand-100 relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute -bottom-16 -right-16 w-56 h-56 rounded-full bg-saffron/15 blur-2xl"
          />

          <div className="relative space-y-6">
            <div className="inline-flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-saffron to-maroon flex items-center justify-center text-white shadow-md shadow-saffron/25">
                <Utensils size={20} />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-saffron">RestoOS</p>
                <h1 className="text-lg font-extrabold text-maroon leading-tight">Indian Restaurant OS</h1>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/80 text-maroon border border-brand-200 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Multi-Branch POS Platform
              </span>
              <h2 className="text-2xl xl:text-3xl font-extrabold text-maroon leading-snug tracking-tight">
                Run every table, kitchen &amp; counter in sync.
              </h2>
              <p className="text-sm text-gray-600 leading-relaxed">
                Fast billing, live KOT routing, inventory tracking, and automated WhatsApp invoices in one workspace.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <div className="flex items-start gap-3 p-3 rounded-2xl bg-white/75 border border-brand-100 shadow-sm">
                <div className="p-2 rounded-xl bg-brand-50 text-saffron shrink-0">
                  <ChefHat size={18} />
                </div>
                <div>
                  <p className="text-xs font-bold text-maroon">Live KDS &amp; Order Flow</p>
                  <p className="text-xs text-gray-500">Instant dine-in, takeaway &amp; delivery sync</p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-3 rounded-2xl bg-white/75 border border-brand-100 shadow-sm">
                <div className="p-2 rounded-xl bg-brand-50 text-maroon shrink-0">
                  <Receipt size={18} />
                </div>
                <div>
                  <p className="text-xs font-bold text-maroon">GST Billing &amp; WhatsApp Receipts</p>
                  <p className="text-xs text-gray-500">One-click thermal print &amp; customer invoices</p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-3 rounded-2xl bg-white/75 border border-brand-100 shadow-sm">
                <div className="p-2 rounded-xl bg-brand-50 text-saffron shrink-0">
                  <BarChart3 size={18} />
                </div>
                <div>
                  <p className="text-xs font-bold text-maroon">Real-Time Branch Analytics</p>
                  <p className="text-xs text-gray-500">Daily EOD, P&amp;L, staff &amp; inventory insights</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Right Auth Panel ── */}
        <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center bg-white">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden items-center justify-center gap-3 mb-6">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-saffron to-maroon flex items-center justify-center text-white shadow-md shadow-saffron/25">
              <Utensils size={20} />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-saffron">RestoOS</p>
              <h1 className="text-xl font-extrabold text-maroon leading-tight">Indian Restaurant OS</h1>
            </div>
          </div>

          <div className="mb-6">
            <h2 className="text-2xl font-extrabold text-gray-900 tracking-tight">
              {confirmationResult ? 'Verify your identity' : 'Sign in to your dashboard'}
            </h2>
            <p className="mt-1 text-sm text-gray-500">
              {confirmationResult
                ? 'Complete the one-time security check to continue'
                : 'Choose your preferred sign-in method below'}
            </p>
          </div>

          {error && (
            <div className="mb-5 flex items-start gap-2.5 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm animate-fade-in">
              <span className="mt-0.5 h-2 w-2 rounded-full bg-red-500 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Modern Segmented Pill Tabs */}
          {!confirmationResult && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-black/[0.05] rounded-2xl mb-6">
              <button
                type="button"
                onClick={() => { setLoginMethod('phone'); setError(''); }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-bold transition-all ${
                  loginMethod === 'phone'
                    ? 'bg-white text-[#1D1D1F] shadow-apple-sm'
                    : 'text-gray-600 hover:text-[#1D1D1F]'
                }`}
              >
                <Smartphone size={16} />
                Mobile Number
              </button>
              <button
                type="button"
                onClick={() => { setLoginMethod('email'); setError(''); }}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-bold transition-all ${
                  loginMethod === 'email'
                    ? 'bg-white text-[#1D1D1F] shadow-apple-sm'
                    : 'text-gray-600 hover:text-[#1D1D1F]'
                }`}
              >
                <Mail size={16} />
                Email &amp; Password
              </button>
            </div>
          )}

          {loginMethod === 'phone' ? (
            !confirmationResult ? (
              <form className="space-y-5" onSubmit={handleSendOtp}>
                <div>
                  <label htmlFor="phone" className="block text-sm font-semibold text-gray-700 mb-1.5">
                    Phone Number
                  </label>
                  <div className="flex items-stretch rounded-xl border border-gray-300 bg-white overflow-hidden transition-all focus-within:border-maroon focus-within:ring-2 focus-within:ring-saffron/25 shadow-sm">
                    <select
                      aria-label="Country code"
                      value={countryDial}
                      onChange={(e) => setCountryDial(e.target.value)}
                      className="px-2.5 bg-brand-50 border-r border-gray-200 text-xs sm:text-sm font-semibold text-maroon focus:outline-none cursor-pointer"
                    >
                      <option value="+91">🇮🇳 +91</option>
                      <option value="+1">🇺🇸 +1</option>
                      <option value="+44">🇬🇧 +44</option>
                      <option value="+971">🇦🇪 +971</option>
                      <option value="+966">🇸🇦 +966</option>
                      <option value="+65">🇸🇬 +65</option>
                      <option value="+61">🇦🇺 +61</option>
                      <option value="+81">🇯🇵 +81</option>
                      <option value="+49">🇩🇪 +49</option>
                      <option value="+33">🇫🇷 +33</option>
                      <option value="+974">🇶🇦 +974</option>
                      <option value="+973">🇧🇭 +973</option>
                      <option value="+965">🇰🇼 +965</option>
                      <option value="+968">🇴🇲 +968</option>
                      <option value="+60">🇲🇾 +60</option>
                      <option value="+66">🇹🇭 +66</option>
                      <option value="+62">🇮🇩 +62</option>
                      <option value="+63">🇵🇭 +63</option>
                      <option value="+27">🇿🇦 +27</option>
                      <option value="+234">🇳🇬 +234</option>
                    </select>
                    <input
                      type="tel"
                      name="phone"
                      id="phone"
                      maxLength={15}
                      className="flex-1 min-w-0 block w-full px-3.5 py-3 border-0 bg-transparent text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0 text-sm font-medium tracking-wide"
                      placeholder={countryDial === '+91' ? '98765 43210' : 'Phone number'}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      required
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-gray-400">
                    We&apos;ll send a 6-digit verification code via SMS.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={phone.length < 7 || loading}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl shadow-md shadow-maroon/20 text-sm font-semibold text-white bg-gradient-to-r from-maroon to-[#9b1c1c] hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:shadow-none transition-all"
                >
                  {loading ? (
                    <>
                      <Loader2 size={17} className="animate-spin" />
                      Sending OTP...
                    </>
                  ) : (
                    <>
                      Send OTP
                      <ArrowRight size={17} />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form className="space-y-5" onSubmit={handleVerifyOtp}>
                <div className="rounded-2xl bg-brand-50/70 border border-brand-100 px-4 py-5 space-y-4">
                  <div className="text-center space-y-1">
                    <h3 className="text-lg font-bold text-maroon">
                      {otpStatus === 'verifying'
                        ? 'Checking your code'
                        : otpStatus === 'success'
                        ? 'Code verified'
                        : otpStatus === 'error'
                        ? 'Incorrect code'
                        : 'Enter your code'}
                    </h3>
                    <p className="text-xs sm:text-sm text-gray-600">
                      {otpStatus === 'verifying'
                        ? 'One moment — we’re confirming it'
                        : otpStatus === 'success'
                        ? 'Signing you in to your dashboard...'
                        : `We texted a 6-digit code to ${countryDial} ${phone}`}
                    </p>
                  </div>

                  <div className="py-1 flex justify-center">
                    <OTPInput
                      value={otp}
                      onChange={setOtp}
                      length={6}
                      status={otpStatus}
                      onComplete={verifyOtpCode}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={otp.length !== 6 || loading || otpStatus !== 'idle'}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl shadow-md shadow-maroon/20 text-sm font-semibold text-white bg-gradient-to-r from-maroon to-[#9b1c1c] hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:shadow-none transition-all"
                >
                  {otpStatus === 'verifying' ? (
                    <>
                      <Loader2 size={17} className="animate-spin" />
                      Checking code...
                    </>
                  ) : otpStatus === 'success' ? (
                    'Verified!'
                  ) : (
                    <>
                      Verify &amp; Login
                      <ArrowRight size={17} />
                    </>
                  )}
                </button>

                <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1 text-sm">
                  <button
                    type="button"
                    disabled={otpStatus === 'verifying' || otpStatus === 'success'}
                    onClick={() => {
                      setConfirmationResult(null);
                      setOtp('');
                      setOtpStatus('idle');
                      setError('');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-maroon font-medium transition-colors disabled:opacity-50"
                  >
                    <ArrowLeft size={14} />
                    Change Phone Number
                  </button>

                  <div className="text-xs text-gray-500">
                    Didn&apos;t get a code?{' '}
                    <button
                      type="button"
                      onClick={handleResendOtp}
                      disabled={resendCooldown > 0 || resendLoading || otpStatus !== 'idle'}
                      className="font-semibold text-maroon hover:text-saffron disabled:text-gray-400 disabled:cursor-not-allowed transition-colors"
                    >
                      {resendLoading
                        ? 'Sending...'
                        : resendCooldown > 0
                        ? `Resend in ${resendCooldown}s`
                        : 'Resend'}
                    </button>
                  </div>
                </div>
              </form>
            )
          ) : (
            <form className="space-y-4" onSubmit={handleEmailSignIn}>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Email Address</label>
                <div className="relative flex items-center rounded-xl border border-gray-300 bg-white overflow-hidden transition-all focus-within:border-maroon focus-within:ring-2 focus-within:ring-saffron/25 shadow-sm">
                  <Mail size={16} className="ml-3.5 text-gray-400 shrink-0" />
                  <input
                    type="email"
                    className="w-full px-3 py-3 border-0 bg-transparent text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0 text-sm"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="staff@restaurant.com"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Password</label>
                <div className="relative flex items-center rounded-xl border border-gray-300 bg-white overflow-hidden transition-all focus-within:border-maroon focus-within:ring-2 focus-within:ring-saffron/25 shadow-sm">
                  <Lock size={16} className="ml-3.5 text-gray-400 shrink-0" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="w-full px-3 py-3 border-0 bg-transparent text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0 text-sm"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="pr-3.5 pl-2 text-gray-400 hover:text-maroon transition-colors"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div className="pt-1">
                <button
                  type="submit"
                  disabled={!email || !password || loading}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl shadow-md shadow-maroon/20 text-sm font-semibold text-white bg-gradient-to-r from-maroon to-[#9b1c1c] hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:shadow-none transition-all"
                >
                  {loading ? (
                    <>
                      <Loader2 size={17} className="animate-spin" />
                      Signing in...
                    </>
                  ) : (
                    <>
                      Sign In
                      <ArrowRight size={17} />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {!confirmationResult && (
            <div className="mt-6">
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-200" />
                </div>
                <div className="relative flex justify-center text-xs uppercase tracking-wider">
                  <span className="px-3 bg-white text-gray-400 font-medium">Or continue with</span>
                </div>
              </div>

              <div className="mt-5">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 border border-gray-200 rounded-xl shadow-sm text-sm font-semibold text-gray-700 bg-white hover:bg-brand-50/60 hover:border-brand-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-saffron transition-all"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.08.73-2.46 1.16-4.225 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.15 7.21 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.78 1.03 5.16l4-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.85c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.85 1.03 6.84l4 3.14c.98-2.94 3.73-5.13 6.97-5.13Z"
                    />
                  </svg>
                  Continue with Google
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
