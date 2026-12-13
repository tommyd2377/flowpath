import Link from 'next/link';
import InformationPage, { ContactLink } from '../InformationPage';

export const metadata = {
  title: 'iPhone Support | FlowPath News',
  description: 'Get help with the briefing, voice conversations, captions and privacy in FlowPath News for iPhone.',
};

export default function SupportPage() {
  return (
    <InformationPage title="Support">
      <p>Choose a headline to explore the reporting, or tap the waveform to talk through the news.
        You can interrupt with a question at any time. Tap the waveform again to end the conversation.</p>

      <aside>
        <h2>Get help</h2>
        <p>Use the email address on Thomas’s contact page. Include your iPhone model, iOS version and what
          happened. Please leave out recordings, transcripts and sensitive information.</p>
        <ContactLink />
      </aside>

      <h2>Common questions</h2>
      <details open>
        <summary>Why can’t I start a conversation?</summary>
        <p>Wait for the briefing to load. Tap the waveform and review the AI sharing notice.
          Voice needs an internet connection and microphone access. If you previously declined the
          microphone, open Settings → Privacy &amp; Security → Microphone and enable FlowPath News.</p>
        <p>If you cannot hear a response, check the media volume and whether audio is playing through
          Bluetooth headphones. Try a voice preview to check playback without using the microphone.</p>
      </details>
      <details>
        <summary>How do I change the voice or turn on captions?</summary>
        <p>End the conversation and tap the voice name at the top. Press play to preview a voice,
          select a name and tap Done. You can turn on Show live captions here or use the captions
          button during a conversation.</p>
      </details>
      <details>
        <summary>Why did the conversation stop?</summary>
        <p>A session can last up to five minutes and ends after about 45 seconds of inactivity.
          Leaving the app, a phone call or a lost connection can also interrupt it. Return to the app
          and tap the waveform to start a new conversation.</p>
      </details>
      <details>
        <summary>Why is refresh unavailable?</summary>
        <p>Everyone shares a briefing. The refresh control shows when the next update is available,
          usually five minutes after the last refresh. If the briefing does not load, check your
          connection and try again.</p>
      </details>
      <details>
        <summary>How do I check a story or report a mistake?</summary>
        <p>Open Reporting &amp; sources below the story to read the underlying reporting. AI summaries
          can be wrong, and possible paths are hypothetical. To flag a problem, send the headline,
          briefing date and a short description using the contact link above.</p>
      </details>
      <details>
        <summary>How do I change permissions or request deletion?</summary>
        <p>End any conversation, open About with the info button and choose Withdraw voice permission
          or Withdraw all AI permissions. For stored data, follow the <Link href="/privacy#requests">privacy
          and deletion instructions</Link>.</p>
      </details>
    </InformationPage>
  );
}
