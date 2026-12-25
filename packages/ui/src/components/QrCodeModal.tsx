/**
 * 二维码分享弹窗（支持单节点 URI / 订阅链接 / 自托管用户凭证）
 */
import React, { useEffect, useState } from 'react';
import { Copy, QrCode, X } from 'lucide-react';
import QRCode from 'qrcode';

interface Props {
  title: string;
  subtitle?: string;
  value: string;
  onClose: () => void;
}

export const QrCodeModal: React.FC<Props> = ({ title, subtitle, value, onClose }) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    QRCode.toDataURL(value, { width: 260, margin: 2, errorCorrectionLevel: 'M' })
      .then(setDataUrl)
      .catch(() => setDataUrl(''));
  }, [value]);

  const handleCopy = () => {
    if (window.omniAndroidBridge) {
      window.omniAndroidBridge.invoke('writeClipboard', JSON.stringify({ text: value }));
    } else if (window.webkit?.messageHandlers?.omniIosBridge) {
      window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'writeClipboard', payload: { text: value } });
    } else {
      navigator.clipboard?.writeText(value);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-md max-h-[90vh] overflow-y-auto p-6 bg-slate-900 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <QrCode className="w-4 h-4 text-cyan-400" />
              {title}
            </h3>
            {subtitle && <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex justify-center">
          {dataUrl ? (
            <img src={dataUrl} alt="QR Code" className="w-60 h-60 rounded-xl bg-white p-2 shadow-lg" />
          ) : (
            <div className="w-60 h-60 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-xs text-slate-400">
              正在生成二维码...
            </div>
          )}
        </div>

        <textarea
          readOnly
          rows={3}
          value={value}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[11px] font-mono text-cyan-200"
        />

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-2 rounded-xl bg-slate-800 text-xs">
            关闭
          </button>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs"
          >
            <Copy className="w-3.5 h-3.5" />
            {copied ? '已复制' : '复制链接'}
          </button>
        </div>
      </div>
    </div>
  );
};
