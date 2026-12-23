import mongoose from 'mongoose';
import { anthropic, openrouter, OPENROUTER_MODEL } from '../config/claude';
import { Invoice } from '../models/Invoice';
import { Order } from '../models/Order';
import { InventoryItem } from '../models/InventoryItem';
import { StaffMember } from '../models/StaffMember';
import { Attendance } from '../models/Attendance';
import { resolveOutletContext } from '../utils/outletContext';
import { getZonedDateISO, getZonedDayRange, getZonedMonthISO, getZonedMonthRange } from '../utils/timezoneDate';
import { formatCurrencyAmount } from '@restaurant/types';

function useOpenRouter(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

function requireAIClient(): void {
  if (!useOpenRouter() && !process.env.ANTHROPIC_API_KEY?.trim()) {
    throw new Error('AI API key missing (set OPENROUTER_API_KEY or ANTHROPIC_API_KEY)');
  }
}

export function buildSystemPrompt(outletMeta?: { countryCode?: string; currencyCode?: string; taxLabel?: string }): string {
  const country = outletMeta?.countryCode || 'IN';
  const currency = outletMeta?.currencyCode || 'INR';
  const taxLabel = outletMeta?.taxLabel || 'GST';
  const isIndia = country === 'IN' && currency === 'INR';

  return `You are an expert restaurant management consultant${isIndia ? ' for an Indian restaurant' : ''}. You have deep knowledge of:
- ${isIndia ? 'Indian cuisine, ingredients, and cooking methods' : 'Culinary operations, ingredients, menu engineering, and kitchen workflows'}
- ${isIndia ? 'Indian GST regulations (CGST/SGST), GSTR-1, GSTR-3B filing' : `Local ${taxLabel} tax compliance and financial reporting in ${country}`}
- Food cost management, table turn optimization, and restaurant operations
- ${isIndia ? 'Local Indian festivals and their impact on business (Diwali, Holi, Navratri, Eid, Christmas, Durga Puja)' : 'Local seasonal events, holidays, and peak dining patterns'}
- Staff management and shift planning
- Menu pricing and upsell strategies

You are given REAL-TIME DATA from the restaurant's management system. Use this data to give SPECIFIC, ACTIONABLE, and PRACTICAL advice — not generic tips. When referencing numbers, use exact figures from the data provided.

IMPORTANT RULES:
- When the user writes in Hindi (हिंदी) or another language, respond in the same language.
- Keep responses concise — restaurant owners are busy people.
- Use bullet points and short paragraphs.
- Always reference actual data figures when they're relevant.
- Format monetary values using ${currency} (${isIndia ? 'Indian style ₹1,00,000' : 'local currency formatting'}).`;
}

export const SYSTEM_PROMPT = buildSystemPrompt();

// ─── Fetch live restaurant context ───────────────────────────────────────────

export async function buildRestaurantContext(restaurantId: string): Promise<Record<string, any>> {
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const outletCtx = await resolveOutletContext(restaurantId, null);
  const tz = outletCtx.timezone;
  const cur = outletCtx.currencyCode;
  const taxLabel = outletCtx.taxConfig.taxLabel || 'Tax';
  const now = new Date();
  const todayStr = getZonedDateISO(now, tz);
  const { start: todayStart, end: todayEnd } = getZonedDayRange(todayStr, tz);
  const { start: monthStart, end: monthEnd } = getZonedMonthRange(getZonedMonthISO(now, tz), tz);

  // Parallel fetch
  const [todayInvoices, monthInvoices, orders, lowStock, staff, todayAttendance] = await Promise.all([
    Invoice.find({ restaurantId: rid, createdAt: { $gte: todayStart, $lte: todayEnd } }),
    Invoice.find({ restaurantId: rid, createdAt: { $gte: monthStart, $lte: monthEnd } }),
    Order.find({ restaurantId: rid, status: 'OPEN' }).limit(10),
    InventoryItem.find({ restaurantId: rid, isActive: true })
      .then(items => items.filter(i => i.currentQty <= i.minThreshold)),
    StaffMember.find({ restaurantId: rid, isOnDuty: true, isActive: true }),
    Attendance.find({ restaurantId: rid, date: todayStr }),
  ]);

  // Top items today
  const itemSales: Record<string, { qty: number; rev: number }> = {};
  todayInvoices.forEach(inv => inv.lineItems.forEach(l => {
    const k = l.name; if (!itemSales[k]) itemSales[k] = { qty: 0, rev: 0 };
    itemSales[k].qty += l.quantity; itemSales[k].rev += l.lineTotal;
  }));
  const topItems = Object.entries(itemSales)
    .sort(([,a],[,b]) => b.rev - a.rev)
    .slice(0, 5)
    .map(([name, v]) => `${name}: ${formatCurrencyAmount(v.rev, cur)} (${v.qty} orders)`);

  // Tax totals this month
  const monthTax = {
    label: taxLabel,
    cgst: +monthInvoices.reduce((s, i) => s + i.gstBreakup.reduce((ss, g) => ss + g.cgst, 0), 0).toFixed(outletCtx.decimals),
    sgst: +monthInvoices.reduce((s, i) => s + i.gstBreakup.reduce((ss, g) => ss + g.sgst, 0), 0).toFixed(outletCtx.decimals),
    total: +monthInvoices.reduce((s, i) => s + i.totalGSTINR, 0).toFixed(outletCtx.decimals),
  };

  return {
    countryCode:   outletCtx.countryCode,
    currencyCode:  cur,
    currencySymbol: outletCtx.currencySymbol,
    timezone:      tz,
    taxLabel,
    date:          todayStr,
    time:          now.toLocaleTimeString(outletCtx.locale, { timeZone: tz }),
    todaySales: {
      revenue:    +todayInvoices.reduce((s, i) => s + i.grandTotalINR, 0).toFixed(outletCtx.decimals),
      orders:     todayInvoices.length,
      avgBill:    todayInvoices.length > 0
        ? +(todayInvoices.reduce((s,i) => s + i.grandTotalINR, 0) / todayInvoices.length).toFixed(outletCtx.decimals) : 0,
      cashSales:  +todayInvoices.filter(i => i.paymentMode === 'CASH').reduce((s,i) => s + i.grandTotalINR,0).toFixed(outletCtx.decimals),
      upiSales:   +todayInvoices.filter(i => i.paymentMode === 'UPI').reduce((s,i) => s + i.grandTotalINR,0).toFixed(outletCtx.decimals),
      cardSales:  +todayInvoices.filter(i => i.paymentMode === 'CARD').reduce((s,i) => s + i.grandTotalINR,0).toFixed(outletCtx.decimals),
    },
    topSellingItemsToday: topItems,
    activeOrders: orders.map(o => ({ tableNumber: o.tableNumber, status: o.status })),
    lowStockItems: lowStock.map(i => `${i.name}: ${i.currentQty} ${i.unit} (min: ${i.minThreshold})`),
    staffOnDuty:  staff.map(s => `${s.name} (${s.role}, ${s.currentShift || 'Unknown shift'})`),
    attendanceToday: { present: todayAttendance.filter(a => a.status === 'PRESENT').length, total: todayAttendance.length },
    monthlyTax:   monthTax,
    monthRevenue: +monthInvoices.reduce((s,i) => s + i.grandTotalINR, 0).toFixed(outletCtx.decimals),
  };
}

// ─── Stream chat to client ────────────────────────────────────────────────────

export async function streamChatResponse(
  messages: { role: 'user' | 'assistant'; content: string }[],
  context: Record<string, any>,
  onChunk: (text: string) => void,
  onDone: (totalTokens: number) => void,
) {
  requireAIClient();
  const sysPrompt = buildSystemPrompt(context);

  const contextBlock = `\n\n---\nCURRENT RESTAURANT DATA (use this for your answer):\n${JSON.stringify(context, null, 2)}\n---\n`;

  // Inject context into the first user message
  const augmentedMessages = messages.map((msg, i) => ({
    role: msg.role,
    content: i === 0 && msg.role === 'user'
      ? contextBlock + '\n\nUser question: ' + msg.content
      : msg.content,
  }));

  if (useOpenRouter()) {
    let totalTokens = 0;
    let outputChars = 0;

    const stream = await openrouter.chat.completions.create({
      model: OPENROUTER_MODEL,
      max_tokens: 2048,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: 'system', content: sysPrompt },
        ...augmentedMessages,
      ],
    });

    for await (const chunk of stream) {
      const deltaText = chunk.choices?.[0]?.delta?.content;
      if (deltaText) {
        outputChars += deltaText.length;
        onChunk(deltaText);
      }
      if (chunk.usage?.total_tokens) {
        totalTokens = chunk.usage.total_tokens;
      }
    }

    onDone(totalTokens || Math.ceil(outputChars / 4));
    return;
  }

  let totalInputTokens = 0, totalOutputTokens = 0;

  const stream = await anthropic.messages.stream({
    model:      'claude-opus-4-5',
    max_tokens: 1024,
    system:     sysPrompt,
    messages:   augmentedMessages as any,
  });

  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      onChunk(event.delta.text);
    }
    if (event.type === 'message_delta' && event.usage) {
      totalOutputTokens = event.usage.output_tokens;
    }
    if (event.type === 'message_start' && event.message.usage) {
      totalInputTokens = event.message.usage.input_tokens;
    }
  }

  onDone(totalInputTokens + totalOutputTokens);
}

// ─── Generate daily AI insights ──────────────────────────────────────────────

export async function generateDailyInsights(_restaurantId: string, context: Record<string, any>): Promise<string> {
  requireAIClient();
  const sysPrompt = buildSystemPrompt(context);

  const prompt = `Based on the restaurant data provided, generate exactly 3 specific, actionable insights for the restaurant owner. Each insight must be based on actual numbers from the data.

Format your response as a JSON array with this exact structure (output ONLY valid JSON, no markdown code fences):
[
  { "type": "SALES|INVENTORY|STAFF|MENU|GENERAL", "title": "Short title (max 8 words)", "body": "Specific actionable insight with exact numbers", "priority": "HIGH|MEDIUM|LOW" },
  ...
]

Focus on: unusual patterns, opportunities, risks, and immediate actions needed.`;

  let text = '[]';

  if (useOpenRouter()) {
    const response = await openrouter.chat.completions.create({
      model: OPENROUTER_MODEL,
      max_tokens: 2048,
      messages: [
        { role: 'system', content: sysPrompt },
        {
          role: 'user',
          content: `Restaurant data:\n${JSON.stringify(context, null, 2)}\n\n${prompt}`,
        },
      ],
    });
    text = response.choices?.[0]?.message?.content || '[]';
  } else {
    const response = await anthropic.messages.create({
      model:      'claude-opus-4-5',
      max_tokens: 800,
      system:     sysPrompt,
      messages: [{
        role: 'user',
        content: `Restaurant data:\n${JSON.stringify(context, null, 2)}\n\n${prompt}`,
      }],
    });
    text = response.content[0].type === 'text' ? response.content[0].text : '[]';
  }

  // Extract JSON from response
  const match = text.match(/\[[\s\S]*\]/);
  return match ? match[0] : '[]';
}

// ─── Menu Intelligence ────────────────────────────────────────────────────────

export async function generateMenuSuggestions(_restaurantId: string, context: Record<string, any>, ownerNote: string): Promise<string> {
  requireAIClient();
  const sysPrompt = buildSystemPrompt(context);
  const cur = context.currencyCode || 'INR';

  const userPrompt = `Restaurant data:\n${JSON.stringify(context, null, 2)}\n\nOwner's note: ${ownerNote}\n\nPlease analyze our menu performance and provide:\n1. **Today's Special Suggestions** (based on available inventory)\n2. **Slow-Moving Items to Bundle** (combo deal recommendations with pricing)\n3. **Price Optimization** (items to reprice based on demand)\n4. **Seasonal & Holiday Menu Ideas** (based on upcoming local holidays/festivals this month)\n\nBe specific with prices in ${cur} and item names from our data.`;

  if (useOpenRouter()) {
    const response = await openrouter.chat.completions.create({
      model: OPENROUTER_MODEL,
      max_tokens: 2048,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    return response.choices?.[0]?.message?.content || '';
  }

  const stream = await anthropic.messages.stream({
    model:      'claude-opus-4-5',
    max_tokens: 1200,
    system:     sysPrompt,
    messages: [{
      role: 'user',
      content: userPrompt,
    }],
  });

  let result = '';
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      result += event.delta.text;
    }
  }
  return result;
}
