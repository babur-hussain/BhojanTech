import React, { useState, useRef, useEffect } from 'react';
import { signInWithPopup, RecaptchaVerifier, signInWithPhoneNumber, ConfirmationResult, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, googleProvider } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Utensils } from 'lucide-react';
import { OTPInput, OTPDeckStatus } from '../components/OTPInput';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  
  const [loginMethod, setLoginMethod] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  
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
    let oldContainer = document.getElementById('recaptcha-container');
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
    const formattedPhone = phone.startsWith('+91') ? phone : `+91${phone}`;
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
    <div className="min-h-screen bg-cream flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="mx-auto flex justify-center h-12 w-12 rounded-full bg-saffron items-center text-white">
          <Utensils size={24} />
        </div>
        <h2 className="mt-6 text-center text-3xl font-extrabold text-maroon">
          Indian Restaurant OS
        </h2>
        <p className="mt-2 text-center text-sm text-gray-600">
          Sign in to your dashboard
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-4 shadow sm:rounded-lg sm:px-10 border-t-4 border-saffron">

          {error && (
            <div className="mb-4 bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-md text-sm">
              {error}
            </div>
          )}

          {/* Login Method Tabs */}
          <div className="flex border-b mb-6 text-sm">
            <button
              onClick={() => { setLoginMethod('phone'); setError(''); }}
              className={`flex-1 pb-2 font-semibold transition-colors ${loginMethod === 'phone' ? 'text-maroon border-b-2 border-maroon' : 'text-gray-500 hover:text-gray-700'}`}
            >
              Mobile Number
            </button>
            <button
              onClick={() => { setLoginMethod('email'); setError(''); }}
              className={`flex-1 pb-2 font-semibold transition-colors ${loginMethod === 'email' ? 'text-maroon border-b-2 border-maroon' : 'text-gray-500 hover:text-gray-700'}`}
            >
              Email & Password
            </button>
          </div>

          {loginMethod === 'phone' ? (
            !confirmationResult ? (
              <form className="space-y-6" onSubmit={handleSendOtp}>
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-gray-700">
                    Phone Number
                  </label>
                  <div className="mt-1 flex rounded-md shadow-sm">
                    <span className="inline-flex items-center px-3 rounded-l-md border border-r-0 border-gray-300 bg-gray-50 text-gray-500 sm:text-sm">
                      +91
                    </span>
                    <input
                      type="tel"
                      name="phone"
                      id="phone"
                      maxLength={10}
                      className="flex-1 min-w-0 block w-full px-3 py-2 rounded-none rounded-r-md border border-gray-300 focus:ring-saffron focus:border-saffron sm:text-sm"
                      placeholder="9876543210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      required
                    />
                  </div>
                </div>
                <div>
                  <button
                    type="submit"
                    disabled={phone.length !== 10 || loading}
                    className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-maroon hover:bg-opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? 'Sending OTP...' : 'Send OTP'}
                  </button>
                </div>
              </form>
            ) : (
              <form className="space-y-5" onSubmit={handleVerifyOtp}>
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
                      : `We texted a 6-digit code to +91 ${phone}`}
                  </p>
                </div>

                <div className="py-2 flex justify-center">
                  <OTPInput
                    value={otp}
                    onChange={setOtp}
                    length={6}
                    status={otpStatus}
                    onComplete={verifyOtpCode}
                  />
                </div>

                <div>
                  <button
                    type="submit"
                    disabled={otp.length !== 6 || loading || otpStatus !== 'idle'}
                    className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-semibold text-white bg-maroon hover:bg-opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    {otpStatus === 'verifying'
                      ? 'Checking code...'
                      : otpStatus === 'success'
                      ? 'Verified!'
                      : 'Verify & Login'}
                  </button>
                </div>

                <div className="flex flex-col items-center gap-2 pt-1 text-sm">
                  <div className="text-gray-500">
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
                  <button
                    type="button"
                    disabled={otpStatus === 'verifying' || otpStatus === 'success'}
                    onClick={() => {
                      setConfirmationResult(null);
                      setOtp('');
                      setOtpStatus('idle');
                      setError('');
                    }}
                    className="text-xs text-gray-500 hover:text-maroon font-medium transition-colors disabled:opacity-50"
                  >
                    Change Phone Number
                  </button>
                </div>
              </form>
            )
          ) : (
            <form className="space-y-6" onSubmit={handleEmailSignIn}>
              <div>
                <label className="block text-sm font-medium text-gray-700">Email Address</label>
                <input
                  type="email"
                  className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:ring-saffron focus:border-saffron sm:text-sm"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="staff@restaurant.com"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Password</label>
                <input
                  type="password"
                  className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:ring-saffron focus:border-saffron sm:text-sm"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </div>
              <div>
                <button
                  type="submit"
                  disabled={!email || !password || loading}
                  className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-maroon hover:bg-opacity-90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-maroon disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Signing in...' : 'Sign In'}
                </button>
              </div>
            </form>
          )}

          <div className="mt-6">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-300" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-white text-gray-500">Or continue with</span>
              </div>
            </div>

            <div className="mt-6">
              <button
                onClick={handleGoogleSignIn}
                className="w-full flex justify-center py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-saffron"
              >
                Google
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
