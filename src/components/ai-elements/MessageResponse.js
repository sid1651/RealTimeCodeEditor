import React, { Suspense, lazy, memo } from 'react';

const PlainText = ({ children }) => (
  <div className="aiMessageResponse" style={{ whiteSpace: 'pre-wrap' }}>{children}</div>
);

// The Markdown renderer is large, so it loads with the first AI reply. Until
// it arrives (or if it can't be loaded) the reply shows as plain text.
const Markdown = lazy(async () => {
  try {
    const { Streamdown } = await import('streamdown');
    return {
      default: ({ children }) => (
        <Streamdown className="aiMessageResponse" parseIncompleteMarkdown>{children}</Streamdown>
      ),
    };
  } catch {
    return { default: PlainText };
  }
});

const MessageResponse = memo(({ children }) => (
  <Suspense fallback={<PlainText>{children || ''}</PlainText>}>
    <Markdown>{children || ''}</Markdown>
  </Suspense>
));

MessageResponse.displayName = 'MessageResponse';

export default MessageResponse;
