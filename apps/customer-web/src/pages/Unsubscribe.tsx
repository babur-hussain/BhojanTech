import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { BellOff, CheckCircle2, RotateCcw } from 'lucide-react';
import { api } from '../services/api';
import { LOYALTY_STRINGS as S } from '../i18n/loyalty';

export const Unsubscribe: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';

  const [loading, setLoading] = useState(true);
  const [valid, setValid] = useState(false);
  const [restaurantName, setRestaurantName] = useState('');
  const [doneAction, setDoneAction] = useState<'UNSUBSCRIBE' | 'RESUBSCRIBE' | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .get(`/public/unsubscribe?token=${encodeURIComponent(token)}`)
      .then((res) => {
        setValid(Boolean(res.data?.valid));
        setRestaurantName(res.data?.restaurantName || 'Restaurant');
      })
      .catch(() => setValid(false))
      .finally(() => setLoading(false));
  }, [token]);

  const handleSubmit = async (action: 'UNSUBSCRIBE' | 'RESUBSCRIBE') => {
    setSubmitting(true);
    try {
      await api.post('/public/unsubscribe', { token, action });
      setDoneAction(action);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-5">
      <div className="bg-white rounded-3xl shadow-xl border border-gray-100 p-6 w-full space-y-4 text-center">
        {loading ? (
          <p className="text-sm text-gray-500">Checking unsubscribe link...</p>
        ) : !valid ? (
          <>
            <BellOff size={36} className="mx-auto text-gray-400" />
            <h1 className="text-lg font-bold text-gray-900">{S.messaging.en.unsubInvalidTitle}</h1>
            <p className="text-xs text-gray-500">{S.messaging.en.unsubInvalidBody}</p>
            <button
              onClick={() => navigate('/menu')}
              className="w-full py-3 rounded-xl bg-gray-900 text-white font-bold text-sm"
            >
              Back to Menu
            </button>
          </>
        ) : doneAction ? (
          <>
            <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
            <h1 className="text-lg font-bold text-gray-900">
              {doneAction === 'RESUBSCRIBE'
                ? S.messaging.en.resubDoneTitle
                : S.messaging.en.unsubDoneTitle}
            </h1>
            <p className="text-xs text-gray-500">
              {doneAction === 'RESUBSCRIBE'
                ? S.messaging.en.resubDoneBody(restaurantName)
                : S.messaging.en.unsubDoneBody(restaurantName)}
            </p>
            {doneAction === 'UNSUBSCRIBE' && (
              <button
                onClick={() => handleSubmit('RESUBSCRIBE')}
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-orange-600 underline"
              >
                <RotateCcw size={13} /> Changed your mind? Re-subscribe
              </button>
            )}
          </>
        ) : (
          <>
            <BellOff size={36} className="mx-auto text-orange-500" />
            <h1 className="text-lg font-bold text-gray-900">
              {S.messaging.en.unsubConfirmTitle(restaurantName)}
            </h1>
            <p className="text-xs text-gray-500">{S.messaging.en.unsubConfirmBody}</p>
            <button
              onClick={() => handleSubmit('UNSUBSCRIBE')}
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50"
            >
              {submitting ? 'Updating...' : S.messaging.en.unsubConfirmBtn}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
