import React, { useEffect, useState } from 'react';
import { ChevronDown, Lightbulb, Sparkles } from 'lucide-react';
import { api } from '../../utils/api';

interface AIInsight {
    _id?: string;
    insightText?: string;
    insight?: string;
    body?: string;
    title?: string;
    category?: string;
    dateGenerated?: string;
}

export default function InsightsWidget() {
    const [insights, setInsights] = useState<AIInsight[]>([]);
    const [loading, setLoading] = useState(true);
    const [isOpen, setIsOpen] = useState(true);

    useEffect(() => {
        api.get('/ai/insights')
            .then(res => {
                const data = res.data;
                if (Array.isArray(data)) {
                    setInsights(data);
                } else if (Array.isArray(data?.insights)) {
                    setInsights(data.insights);
                }
            })
            .catch(err => console.error("Could not load insights:", err))
            .finally(() => setLoading(false));
    }, []);

    if (loading) {
        return <div className="animate-pulse bg-white/80 border border-black/[0.05] h-28 rounded-2xl p-4" />;
    }

    if (insights.length === 0) {
        return null; // Don't show if no insights
    }

    return (
        <div className={`apple-card bg-gradient-to-br from-orange-50/40 via-white to-white mb-6 relative overflow-hidden transition-all ${isOpen ? 'p-5' : 'px-5 py-3.5'}`}>
            {isOpen && (
                <div className="absolute top-3 right-12 opacity-[0.07] pointer-events-none">
                    <Sparkles size={56} className="text-saffron" />
                </div>
            )}

            <button
                type="button"
                onClick={() => setIsOpen((prev) => !prev)}
                aria-expanded={isOpen}
                className={`w-full flex items-center justify-between gap-3 text-left relative z-10 group ${isOpen ? 'mb-3.5' : ''}`}
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-orange-50 flex items-center justify-center shrink-0">
                        <Lightbulb className="text-saffron" size={18} />
                    </div>
                    <h3 className="text-[17px] font-bold tracking-tight text-[#1D1D1F] truncate">
                        Daily AI Insights
                    </h3>
                    <span className="text-xs bg-orange-50 text-saffron px-2.5 py-0.5 rounded-full font-bold border border-orange-200/70 shrink-0">
                        {isOpen ? 'New today' : `${insights.length} insight${insights.length !== 1 ? 's' : ''}`}
                    </span>
                </div>

                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#6E6E73] group-hover:text-[#1D1D1F] px-2 py-1 rounded-lg group-hover:bg-black/[0.04] transition-colors shrink-0">
                    <span className="hidden sm:inline">{isOpen ? 'Hide' : 'Show'}</span>
                    <ChevronDown
                        size={16}
                        className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                    />
                </span>
            </button>

            {isOpen && (
                <div className="space-y-2 relative z-10">
                    {insights.map((insight, idx) => (
                        <div
                            key={insight._id || idx}
                            className="flex items-start gap-2.5 bg-white/90 px-4 py-3 rounded-xl border border-black/[0.06]"
                        >
                            <span className="w-2 h-2 rounded-full bg-saffron mt-2 shrink-0" />
                            <p className="text-sm font-medium text-[#2C2C2E] leading-relaxed">
                                {insight.title ? <strong className="font-bold text-[#1D1D1F]">{insight.title}: </strong> : null}
                                {insight.insightText || insight.insight || insight.body}
                            </p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
