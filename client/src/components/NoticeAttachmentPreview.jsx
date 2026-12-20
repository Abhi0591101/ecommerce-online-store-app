import { isNoticeImage, isNoticePdf, noticeFileHref, noticeFileKind, splitNotice } from '../utils/noticeAttachments';
import './notice-attachment.css';

export default function NoticeAttachmentPreview({ notification, compact = false, filesOnly = false }) {
  const { text, files } = splitNotice(notification);
  return (
    <div className="notice-attach">
      {!filesOnly && text ? (
        <p className={compact ? 'text-[10px] font-semibold text-slate-600 mt-0.5 line-clamp-2' : 'text-slate-600 mt-0.5 whitespace-pre-wrap'}>
          {text}
        </p>
      ) : null}
      {files.length ? (
        <div className={`notice-attach-list ${compact ? 'is-compact' : ''}`}>
          {files.map((file) => {
            const href = noticeFileHref(file.url);
            const image = isNoticeImage(file);
            const pdf = isNoticePdf(file);
            return (
              <a
                key={file.url}
                href={href}
                target="_blank"
                rel="noreferrer"
                title={file.name}
                onClick={(e) => e.stopPropagation()}
                className="notice-attach-thumb"
              >
                {image ? (
                  <img src={href} alt={file.name} />
                ) : pdf ? (
                  <iframe src={`${href}#toolbar=0&navpanes=0`} title={file.name} tabIndex={-1} />
                ) : (
                  <span className="notice-attach-kind">{noticeFileKind(file)}</span>
                )}
                <span className="notice-attach-name">{file.name}</span>
              </a>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
