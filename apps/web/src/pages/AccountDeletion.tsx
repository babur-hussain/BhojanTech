import React from 'react';

export default function AccountDeletion() {
    return (
        <div className="min-h-[100dvh] bg-slate-50 text-slate-800 py-8 sm:py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10 space-y-6">
                <header className="border-b border-slate-200 pb-6">
                    <h1 className="text-3xl font-bold text-slate-900">Account &amp; Data Deletion</h1>
                    <p className="text-sm text-slate-500 mt-2">
                        RestaurantOS (BhojanTech) &bull; Last updated: December 19, 2026
                    </p>
                </header>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">1. How to Request Account Deletion</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        You can request permanent deletion or anonymization of your RestaurantOS account
                        and associated personal data in either of the following ways:
                    </p>
                    <ul className="list-disc pl-5 text-sm leading-relaxed text-slate-600 space-y-1">
                        <li>
                            <strong>Email Request:</strong> Send an email to{' '}
                            <a
                                href="mailto:support@restaurantsos.lfvs.in?subject=Account%20Deletion%20Request"
                                className="text-indigo-600 hover:underline font-medium"
                            >
                                support@restaurantsos.lfvs.in
                            </a>{' '}
                            from your registered email address or include your registered phone number.
                        </li>
                        <li>
                            <strong>Restaurant Administrator:</strong> Ask your restaurant administrator to
                            submit a Data Anonymization / Erasure request from the customer/staff management
                            panel.
                        </li>
                    </ul>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">2. What Data Is Deleted</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        Upon verification, we permanently delete or anonymize your personal profile
                        details (name, phone number, email address, date of birth), loyalty metrics,
                        and device push notification tokens, and suppress future marketing messages.
                    </p>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">3. Data Retained for Legal Compliance</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        Historical tax invoices and financial/GST transaction records may be retained
                        for the statutory retention period required under applicable tax laws.
                    </p>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">4. Processing Time</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        Verified account deletion requests are processed within <strong>7–14 business days</strong>.
                    </p>
                </section>
            </div>
        </div>
    );
}
