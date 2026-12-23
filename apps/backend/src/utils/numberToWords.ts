import { getCurrencyMeta } from '@restaurant/types';

/**
 * Converts a monetary amount to human-readable words.
 * Supports INR (Crore/Lakh + Hindi translation) and any ISO 4217 currency (Million/Billion + decimal minor unit words).
 * Calling `amountInWords(amount)` with no currencyCode preserves exact historical INR behavior.
 */

const ones_en = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen'];

const tens_en = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty',
  'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const ones_hi = ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस'];

const tens_hi = ['', '', 'बीस', 'तीस', 'चालीस', 'पचास',
  'साठ', 'सत्तर', 'अस्सी', 'नब्बे'];

function twoDigit(n: number, ones: string[], tens: string[]): string {
  if (n === 0) return '';
  if (n < 20) return ones[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return tens[t] + (o ? ' ' + ones[o] : '');
}

function threeDigit(n: number, ones_arr: string[], tens_arr: string[], hundred: string): string {
  if (n === 0) return '';
  const h = Math.floor(n / 100);
  const r = n % 100;
  return (h ? ones_arr[h] + ' ' + hundred + (r ? ' ' : '') : '') + twoDigit(r, ones_arr, tens_arr);
}

function integerToWordsIndianEN(n: number): string {
  let rupees = Math.max(0, Math.floor(n));
  if (rupees === 0) return 'Zero';

  let result = '';
  if (rupees >= 10_00_00_000) {
    result += threeDigit(Math.floor(rupees / 10_00_00_000), ones_en, tens_en, 'Hundred') + ' Crore ';
    rupees %= 10_00_00_000;
  }
  if (rupees >= 1_00_000) {
    result += threeDigit(Math.floor(rupees / 1_00_000), ones_en, tens_en, 'Hundred') + ' Lakh ';
    rupees %= 1_00_000;
  }
  if (rupees >= 1_000) {
    result += threeDigit(Math.floor(rupees / 1_000), ones_en, tens_en, 'Hundred') + ' Thousand ';
    rupees %= 1_000;
  }
  result += threeDigit(rupees, ones_en, tens_en, 'Hundred');
  return result.trim();
}

function integerToWordsWesternEN(n: number): string {
  let num = Math.max(0, Math.floor(n));
  if (num === 0) return 'Zero';

  let result = '';
  if (num >= 1_000_000_000) {
    result += threeDigit(Math.floor(num / 1_000_000_000), ones_en, tens_en, 'Hundred') + ' Billion ';
    num %= 1_000_000_000;
  }
  if (num >= 1_000_000) {
    result += threeDigit(Math.floor(num / 1_000_000), ones_en, tens_en, 'Hundred') + ' Million ';
    num %= 1_000_000;
  }
  if (num >= 1_000) {
    result += threeDigit(Math.floor(num / 1_000), ones_en, tens_en, 'Hundred') + ' Thousand ';
    num %= 1_000;
  }
  result += threeDigit(num, ones_en, tens_en, 'Hundred');
  return result.trim();
}

function toWordsEN(amount: number, currencyCode = 'INR'): string {
  const meta = getCurrencyMeta(currencyCode);
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;

  if (meta.code === 'INR') {
    const whole = Math.round(safe);
    if (whole === 0) return 'Zero Rupees Only';
    return `${integerToWordsIndianEN(whole)} Rupees Only`;
  }

  const factor = 10 ** meta.decimals;
  const totalMinor = Math.round((safe + Number.EPSILON) * factor);
  const whole = Math.floor(totalMinor / factor);
  const minor = totalMinor % factor;

  const wholeUnit = whole === 1 ? meta.wordSingular : meta.wordPlural;
  const wholeText =
    meta.shortScale === 'INDIAN'
      ? integerToWordsIndianEN(whole)
      : integerToWordsWesternEN(whole);

  if (minor > 0 && meta.decimals > 0) {
    const minorText = integerToWordsWesternEN(minor);
    return `${wholeText} ${wholeUnit} and ${minorText} ${meta.minorWord} Only`;
  }
  return `${wholeText} ${wholeUnit} Only`;
}

function toWordsHI(rupees: number): string {
  rupees = Math.round(Math.max(0, Number.isFinite(rupees) ? rupees : 0));
  if (rupees === 0) return 'शून्य रुपये मात्र';

  let result = '';
  if (rupees >= 10_00_00_000) {
    result += threeDigit(Math.floor(rupees / 10_00_00_000), ones_hi, tens_hi, 'सौ') + ' करोड़ ';
    rupees %= 10_00_00_000;
  }
  if (rupees >= 1_00_000) {
    result += threeDigit(Math.floor(rupees / 1_00_000), ones_hi, tens_hi, 'सौ') + ' लाख ';
    rupees %= 1_00_000;
  }
  if (rupees >= 1_000) {
    result += threeDigit(Math.floor(rupees / 1_000), ones_hi, tens_hi, 'सौ') + ' हज़ार ';
    rupees %= 1_000;
  }
  result += threeDigit(rupees, ones_hi, tens_hi, 'सौ');
  return result.trim() + ' रुपये मात्र';
}

export const amountInWords = (amount: number, currencyCode = 'INR') => {
  const code = (currencyCode || 'INR').trim().toUpperCase();
  return {
    english: toWordsEN(amount, code),
    hindi: code === 'INR' ? toWordsHI(amount) : '',
  };
};
