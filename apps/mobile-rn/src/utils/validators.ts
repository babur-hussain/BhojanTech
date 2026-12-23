/**
 * Validates customer/staff phone number (supports 10-digit Indian numbers or 7-15 digit E.164 international numbers)
 */
export function isValidIndianPhone(phone: string): boolean {
    const trimmed = (phone || '').trim();
    const digits = trimmed.replace(/\D/g, '');
    if (trimmed.startsWith('+')) {
        return digits.length >= 7 && digits.length <= 15;
    }
    return /^[6-9]\d{9}$/.test(digits) || (digits.length >= 7 && digits.length <= 15);
}

export function isValidGlobalPhone(phone: string): boolean {
    const digits = (phone || '').replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15;
}

/**
 * Validates 6-digit OTP
 */
export function isValidOTP(otp: string): boolean {
    return /^\d{6}$/.test(otp.trim());
}

/**
 * Validates email address format
 */
export function isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
