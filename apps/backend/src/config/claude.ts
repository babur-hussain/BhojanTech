import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import dotenv from 'dotenv';

dotenv.config();

const anthropicKey = process.env.ANTHROPIC_API_KEY || '';
const openrouterKey = process.env.OPENROUTER_API_KEY || '';

export const anthropic = new Anthropic({
  apiKey: anthropicKey,
});

export const openrouter = new OpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: openrouterKey,
  defaultHeaders: {
    'HTTP-Referer': process.env.API_URL || 'https://restaurantsos.lfvs.in',
    'X-Title': 'RestoOS',
  },
});

export const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openrouter/free';
export const DEFAULT_MODEL = openrouterKey ? OPENROUTER_MODEL : 'claude-opus-4-5';
