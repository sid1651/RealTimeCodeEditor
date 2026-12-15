import React, { memo } from 'react';
import { Streamdown } from 'streamdown';
import 'streamdown/styles.css';

const MessageResponse = memo(({ children }) => (
  <Streamdown className="aiMessageResponse" parseIncompleteMarkdown>
    {children || ''}
  </Streamdown>
));

MessageResponse.displayName = 'MessageResponse';

export default MessageResponse;
