import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { tFmt, useT } from '../i18n/translations';
import { ParsedMpesaMessage, parseMpesaMessage } from '../lib/mpesaParser';
import { Button } from './ui';

interface MpesaPasteHelperProps {
  onParsed: (parsed: ParsedMpesaMessage) => void;
}

export function MpesaPasteHelper({ onParsed }: MpesaPasteHelperProps) {
  const t = useT();
  const [rawSms, setRawSms] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(null);

  function handleParse() {
    const parsed = parseMpesaMessage(rawSms);
    if (!parsed) {
      setFeedback({ tone: 'err', msg: t.extras.mpesaParseError });
      return;
    }
    onParsed(parsed);
    setFeedback({
      tone: 'ok',
      msg: tFmt(t.extras.mpesaParsedOk, {
        amount: parsed.amountKes.toFixed(2),
        ref: parsed.referenceCode || '—',
      }),
    });
  }

  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
      <label className="block text-xs font-bold text-emerald-900">
        {t.extras.pasteMpesaLabel}
      </label>
      <textarea
        rows={2}
        value={rawSms}
        onChange={(e) => {
          setRawSms(e.target.value);
          setFeedback(null);
        }}
        placeholder={t.extras.pasteMpesaPlaceholder}
        className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="md" variant="secondary" onClick={handleParse}>
          <Sparkles className="h-3.5 w-3.5" />
          {t.extras.parseMpesaBtn}
        </Button>
        {feedback && (
          <span
            className={`text-xs font-semibold ${
              feedback.tone === 'ok' ? 'text-emerald-800' : 'text-red-700'
            }`}
          >
            {feedback.msg}
          </span>
        )}
      </div>
    </div>
  );
}
