import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Sparkles, X, Loader2 } from 'lucide-react';
import { api } from '../../utils/api';
import { getAccessToken, refreshWebSession } from '../../utils/authToken';

interface MenuIntelligenceModalProps {
    onClose: () => void;
    restaurantId?: string;
}

export default function MenuIntelligenceModal({ onClose }: MenuIntelligenceModalProps) {
    const [competitorContext, setCompetitorContext] = useState('');
    const [loading, setLoading] = useState(false);
    const [suggestions, setSuggestions] = useState<string | null>(null);

    const generateSuggestions = async () => {
        setLoading(true);
        setSuggestions('');
        try {
            let token = getAccessToken();
            const baseUrl = api.defaults.baseURL || 'https://server.bhojantech.lfvs.in/api';
            let res = await fetch(`${baseUrl}/ai/menu-intelligence`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ ownerNote: competitorContext || 'Suggest combos and pricing optimizations' }),
            });
            if (res.status === 401) {
                const refreshed = await refreshWebSession().catch(() => null);
                if (refreshed?.accessToken) {
                    token = refreshed.accessToken;
                    res = await fetch(`${baseUrl}/ai/menu-intelligence`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({ ownerNote: competitorContext || 'Suggest combos and pricing optimizations' }),
                    });
                }
            }
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                setSuggestions(`**Error:** ${errData.error || `Request failed (${res.status})`}`);
                return;
            }
            if (res.body) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let acc = '';
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    const chunk = decoder.decode(value, { stream: true });
                    for (const line of chunk.split('\n\n')) {
                        if (!line.startsWith('data: ')) continue;
                        const payload = line.slice(6).trim();
                        if (!payload || payload === '[DONE]') continue;
                        try {
                            const parsed = JSON.parse(payload);
                            if (parsed.text) {
                                acc += parsed.text;
                                setSuggestions(acc);
                            }
                        } catch { /* ignore partial SSE frames */ }
                    }
                }
            }
        } catch (err) {
            setSuggestions("**Error connecting to AI service.**");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">

                {/* Header */}
                <div className="bg-gradient-to-r from-orange-400 to-[#F47E3E] text-white p-6 flex justify-between items-center">
                    <div className="flex items-center space-x-2">
                        <Sparkles size={24} />
                        <h2 className="text-2xl font-bold">AI Menu Intelligence</h2>
                    </div>
                    <button onClick={onClose} className="hover:bg-white/20 p-2 rounded-full transition-colors">
                        <X size={24} />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-6 bg-gray-50 flex flex-col gap-6">
                    <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                        <h3 className="font-semibold text-gray-800 mb-2">Provide Competitor/Market Context (Optional)</h3>
                        <p className="text-sm text-gray-500 mb-4">Tell Claude about the local competition, upcoming festivals, or target audience to get more tailored menu combo and pricing suggestions.</p>
                        <textarea
                            value={competitorContext}
                            onChange={(e) => setCompetitorContext(e.target.value)}
                            className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-transparent"
                            placeholder="e.g. A new North Indian restaurant opened next door selling cheap thalis. Navratri is coming up next week..."
                            rows={4}
                        />
                        <div className="flex justify-end mt-4">
                            <button
                                onClick={generateSuggestions}
                                disabled={loading}
                                className="flex items-center gap-2 bg-[#F47E3E] hover:bg-orange-600 text-white font-medium py-2 px-6 rounded-lg transition-colors disabled:opacity-70"
                            >
                                {loading ? <Loader2 className="animate-spin" size={18} /> : <Sparkles size={18} />}
                                {loading ? 'Analyzing Data...' : 'Analyze & Suggest'}
                            </button>
                        </div>
                    </div>

                    {suggestions && (
                        <div className="bg-white p-6 rounded-xl border border-orange-200 shadow-sm">
                            <h3 className="font-bold text-lg text-maroon mb-4 flex items-center gap-2">
                                <Sparkles size={18} className="text-[#F47E3E]" /> Recommendations
                            </h3>
                            <div className="prose prose-orange max-w-none text-gray-700">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>{suggestions}</ReactMarkdown>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
