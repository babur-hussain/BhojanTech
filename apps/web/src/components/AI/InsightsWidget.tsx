import React, { useEffect, useState } from 'react';
import { Lightbulb, Sparkles } from 'lucide-react';
import { api } from '../../utils/api';

interface AIInsight {
    _id?: string;
    insightText?: string;
    insight?: string;
    title?: string;
    category?: string;
    dateGenerated?: string;
}

export default function InsightsWidget() {
    const [insights, setInsights] = useState<AIInsight[]>([]);
    const [loading, setLoading] = useState(true);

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
        <div className="apple-card bg-gradient-to-br from-orange-50/40 via-white to-white p-5 mb-6 relative overflow-hidden">
            <div className="absolute top-3 right-4 opacity-[0.07] pointer-events-none">
                <Sparkles size={56} className="text-saffron" />
            </div>

            <div className="flex items-center gap-2.5 mb-3.5">
                <div className="w-8 h-8 rounded-xl bg-orange-50 flex items-center justify-center">
                    <Lightbulb className="text-saffron" size={17} />
                </div>
                <h3 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F]">Daily AI Insights</h3>
                <span className="text-[11px] bg-orange-50 text-saffron px-2 py-0.5 rounded-full font-semibold border border-orange-200/60">
                    New today
                </span>
            </div>

            <div className="space-y-2 relative z-10">
                {insights.map((insight, idx) => (
                    <div
                        key={insight._id || idx}
                        className="flex items-start gap-2.5 bg-white/90 px-3.5 py-2.5 rounded-xl border border-black/[0.05]"
                    >
                        <span className="w-1.5 h-1.5 rounded-full bg-saffron mt-2 shrink-0" />
                        <p className="text-[13px] text-[#3A3A3C] leading-relaxed">
                            {insight.title ? <strong className="font-semibold text-[#1D1D1F]">{insight.title}: </strong> : null}
                            {insight.insightText || insight.insight}
                        </p>
                    </div>
                ))}
            </div>
        </div>
    );
}
