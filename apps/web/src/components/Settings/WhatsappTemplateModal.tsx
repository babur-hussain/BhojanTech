import React, { useState, useEffect } from 'react';
import { api } from '../../utils/api';
import { X, RefreshCw, Save } from 'lucide-react';
import { toast } from '../../utils/feedback';

interface Props {
    integrationId: string;
    onClose: () => void;
}

export default function WhatsappTemplateModal({ integrationId, onClose }: Props) {
    const [templates, setTemplates] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    // Config state
    const [invoiceTemplateName, setInvoiceTemplateName] = useState('');
    const [invoiceMapping, setInvoiceMapping] = useState<Record<string, string>>({});

    const [bookingTemplateName, setBookingTemplateName] = useState('');
    const [bookingMapping, setBookingMapping] = useState<Record<string, string>>({});

    const INVOICE_FIELDS = [
        'CustomerName', 'CustomerPhone', 'InvoiceNumber', 'InvoiceUrl', 'Amount', 'Date', 'RestaurantName', 'PaymentStatus'
    ];

    const BOOKING_FIELDS = [
        'CustomerName', 'CustomerPhone', 'BookingDate', 'BookingTime', 'Guests', 'TableNumber', 'RestaurantName', 'BookingStatus'
    ];

    useEffect(() => {
        fetchTemplates();
        fetchIntegrationConfig();
    }, [integrationId]);

    const fetchIntegrationConfig = async () => {
        try {
            // Re-fetch integration to get its whatsappConfig
            const res = await api.get(`/integrations`);
            const intg = res.data.find((i: any) => i._id === integrationId);
            if (intg?.whatsappConfig) {
                setInvoiceTemplateName(intg.whatsappConfig.invoiceTemplateName || '');
                setInvoiceMapping(intg.whatsappConfig.invoiceTemplateMapping || {});
                setBookingTemplateName(intg.whatsappConfig.bookingTemplateName || '');
                setBookingMapping(intg.whatsappConfig.bookingTemplateMapping || {});
            }
        } catch (e) {
            console.error(e);
        }
    };

    const fetchTemplates = async () => {
        try {
            setLoading(true);
            setErrorMsg(null);
            const res = await api.get(`/integrations/${integrationId}/whatsapp-templates`);
            if (res.data?.error) {
                setErrorMsg(res.data.error);
                setTemplates([]);
                return;
            }
            setTemplates(res.data?.data || []);
        } catch (err: any) {
            console.error(err);
            const msg = err?.response?.data?.error || 'Failed to fetch templates. Check your LoomiFlow credentials.';
            setErrorMsg(msg);
            toast.error(`${msg}\n\nIf your keys expired, use "Edit Keys" on the WhatsApp (LoomiFlow) card to save new credentials.`);
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        try {
            setSaving(true);
            await api.put(`/integrations/${integrationId}`, {
                whatsappConfig: {
                    invoiceTemplateName,
                    invoiceTemplateMapping: invoiceMapping,
                    bookingTemplateName,
                    bookingTemplateMapping: bookingMapping,
                }
            });
            toast.success('WhatsApp configuration saved successfully!');
            onClose();
        } catch (err) {
            console.error(err);
            toast.error('Failed to save configuration.');
        } finally {
            setSaving(false);
        }
    };

    const renderMappingForm = (
        type: 'Invoice' | 'Booking',
        templateName: string,
        setTemplateName: any,
        mapping: Record<string, string>,
        setMapping: any
    ) => {
        const mappableFields = type === 'Invoice' ? INVOICE_FIELDS : BOOKING_FIELDS;
        const selectedTemplate = templates.find(t => t.name === templateName);

        let requiredVariables = 0;
        if (selectedTemplate) {
            // Find body component and count variables like {{1}}
            const bodyComponent = selectedTemplate.components.find((c: any) => c.type === 'BODY');
            if (bodyComponent && bodyComponent.text) {
                const matches = bodyComponent.text.match(/\{\{\d+\}\}/g);
                if (matches) {
                    requiredVariables = matches.length;
                }
            }
        }

        return (
            <div className="bg-gray-50 p-4 rounded-xl border mb-4">
                <h3 className="font-bold mb-3">{type} Template</h3>
                <select
                    value={templateName}
                    onChange={(e) => {
                        setTemplateName(e.target.value);
                        setMapping({}); // reset mapping on template change
                    }}
                    className="w-full p-2.5 bg-white border rounded-lg mb-4"
                >
                    <option value="">-- Select Template --</option>
                    {templates.map(t => (
                        <option key={t.name} value={t.name}>{t.name} ({t.language})</option>
                    ))}
                </select>

                {requiredVariables > 0 && (
                    <div className="space-y-3">
                        <p className="text-sm font-semibold text-gray-700 mb-2">Map Template Variables:</p>
                        {Array.from({ length: requiredVariables }).map((_, i) => {
                            const indexStr = (i + 1).toString();
                            return (
                                <div key={i} className="flex items-center gap-4">
                                    <span className="font-mono bg-white px-2 py-1 border rounded text-sm text-gray-500">
                                        {`{{${indexStr}}}`}
                                    </span>
                                    <span>➔</span>
                                    <select
                                        value={mapping[indexStr] || ''}
                                        onChange={(e) => setMapping({ ...mapping, [indexStr]: e.target.value })}
                                        className="flex-1 p-2 bg-white border rounded text-sm"
                                    >
                                        <option value="">-- Map Field --</option>
                                        {mappableFields.map(f => (
                                            <option key={f} value={f}>{f}</option>
                                        ))}
                                    </select>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
                <div className="flex justify-between items-center p-6 border-b">
                    <h2 className="text-2xl font-bold">Configure WhatsApp Templates</h2>
                    <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-full transition">
                        <X size={20} />
                    </button>
                </div>

                <div className="p-6 overflow-y-auto flex-1">
                    <div className="flex justify-between items-center mb-6">
                        <p className="text-gray-600">
                            Map LoomiFlow templates to RestaurantOS events. Ensure your API keys are correct.
                        </p>
                        <button
                            onClick={fetchTemplates}
                            disabled={loading}
                            className="flex items-center gap-2 text-sm font-bold text-maroon hover:bg-maroon hover:text-white px-3 py-1.5 border border-maroon rounded-lg transition disabled:opacity-50"
                        >
                            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                            Refresh Templates
                        </button>
                    </div>

                    {errorMsg && (
                        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                            {errorMsg} — if your keys expired, close this dialog and click <strong>Edit Keys</strong> on the WhatsApp (LoomiFlow) card.
                        </div>
                    )}

                    {renderMappingForm('Invoice', invoiceTemplateName, setInvoiceTemplateName, invoiceMapping, setInvoiceMapping)}
                    {renderMappingForm('Booking', bookingTemplateName, setBookingTemplateName, bookingMapping, setBookingMapping)}
                </div>

                <div className="p-6 border-t bg-gray-50 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-2.5 font-bold text-gray-600 hover:bg-gray-200 rounded-lg transition">
                        Cancel
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={saving}
                        className="flex items-center gap-2 px-6 py-2.5 font-bold text-white bg-maroon hover:bg-opacity-90 rounded-lg transition disabled:opacity-50"
                    >
                        <Save size={18} />
                        Save Configuration
                    </button>
                </div>
            </div>
        </div>
    );
}
