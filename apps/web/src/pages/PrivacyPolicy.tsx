import React from 'react';

export default function PrivacyPolicy() {
    return (
        <div className="min-h-[100dvh] bg-slate-50 text-slate-800 py-8 sm:py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10 space-y-6">
                <header className="border-b border-slate-200 pb-6">
                    <h1 className="text-3xl font-bold text-slate-900">Privacy Policy</h1>
                    <p className="text-sm text-slate-500 mt-2">
                        RestaurantOS (BhojanTech) &bull; Last updated: December 19, 2026
                    </p>
                </header>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">1. Information We Collect</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        We collect information necessary to operate restaurant point-of-sale, ordering,
                        loyalty, and wallet services, including staff and customer names, phone numbers,
                        email addresses, order and billing records, and device push notification tokens.
                    </p>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">2. Device Permissions</h2>
                    <ul className="list-disc pl-5 text-sm leading-relaxed text-slate-600 space-y-1">
                        <li>
                            <strong>Camera:</strong> Used solely to scan table QR codes and inventory barcodes.
                        </li>
                        <li>
                            <strong>Notifications:</strong> Used to deliver order, kitchen display (KDS), and
                            loyalty updates.
                        </li>
                    </ul>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">3. Third-Party Services</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        We use Google Firebase (Authentication and Cloud Messaging) and Google Sign-In
                        to authenticate users and deliver notifications. Data is transmitted over
                        encrypted HTTPS connections.
                    </p>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">4. Data Retention &amp; Deletion</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        We retain data only as long as required for restaurant operations and statutory
                        tax/GST compliance. Customers and staff may request data export or account
                        anonymization/deletion at any time through the restaurant administrator or by
                        contacting support.
                    </p>
                </section>

                <section className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900">5. Contact Us</h2>
                    <p className="text-sm leading-relaxed text-slate-600">
                        For privacy inquiries or data deletion requests, contact us at{' '}
                        <a
                            href="mailto:support@restaurantsos.lfvs.in"
                            className="text-indigo-600 hover:underline font-medium"
                        >
                            support@restaurantsos.lfvs.in
                        </a>
                        .
                    </p>
                </section>
            </div>
        </div>
    );
}
