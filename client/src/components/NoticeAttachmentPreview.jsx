import { isNoticeImage, noticeFileHref, splitNotice } from '../utils/noticeAttachments';

export default function NoticeAttachmentPreview({ notification, compact = false }) {
  const { text, files } = splitNotice(notification);
  return (
    <div className="space-y-2">
      {text ? (
        <p className={compact ? 'text-[10px] font-semibold text-slate-600 mt-0.5 line-clamp-2' : 'text-slate-600 mt-0.5 whitespace-pre-wrap'}>
          {text}
        </p>
      ) : null}
      {files.map((file) => {
        const href = noticeFileHref(file.url);
        return (
          <a
            key={file.url}
            href={href}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="block"
          >
            {isNoticeImage(file) ? (
              <img
                src={href}
                alt={file.name}
                className={`mt-1 rounded-xl border border-slate-200 bg-white object-contain ${compact ? 'max-h-16' : 'max-h-48 w-full'}`}
              />
            ) : null}
            <span className="mt-1 inline-block text-[11px] font-black text-indigo-700 underline">
              {file.name}
            </span>
          </a>
        );
      })}
    </div>
  );
}
