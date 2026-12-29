import Link from 'next/link';
import InformationPage, { ContactLink } from '../InformationPage';

export const metadata = {
  title: 'Support | FlowPath News',
  description: 'Get help with the briefing, voice conversations, captions and privacy in FlowPath News on the web and iPhone.',
};

export default function SupportPage() {
  return (
    <InformationPage title="Support">
      <p>Choose a headline to explore the reporting, or tap the waveform to talk through the news.
        Choose Read without voice to browse without a microphone. You can interrupt a voice conversation with a question at any time. Tap the waveform again to end the conversation.</p>

      <aside>
        <h2>Get help</h2>
        <p>Email FlowPath News support with what happened and what you expected. Please leave
          out recordings, transcripts and sensitive information.</p>
        <ContactLink />
      </aside>

      <h2>Common questions</h2>
      <details>
        <summary>How do I report an issue?</summary>
        <p>During a news conversation, tap the flag to mark the moment without interrupting the voice.
          After the call, review your marks. In version 1.1, choose individual moments or tap
          Select All to include them in one report. If the voice cut out first, open
          About → Report an issue within 90 seconds to include recent activity. You can also use
          About to describe a problem without starting a conversation.</p>
        <p>Choose the issue, describe what happened and check the preview. You can turn off
          Include technical details. Use Review in Mail if available, or tap Copy report and
          paste it into your email app within ten minutes. You decide whether to send it.</p>
      </details>
      <details open>
        <summary>Why can’t I start a conversation?</summary>
        <p>To go straight to the news, choose Skip for now if offered. Once the briefing is
          ready, tap the waveform and review the AI sharing notice.
          Voice needs an internet connection and microphone access. If you previously declined the
          microphone, open Settings → Privacy &amp; Security → Microphone and enable FlowPath News.</p>
        <p>If you cannot hear a response, check the media volume and whether audio is playing through
          Bluetooth headphones. Try a voice preview to check playback without using the microphone.</p>
      </details>
      <details>
        <summary>How do I change the voice or turn on captions?</summary>
        <p>End the conversation and tap the voice name at the top. Press play to preview a voice,
          select a name and close the picker. App color offers 12 presets and a custom color. About includes Light and Dark appearance. You can turn on Show live captions here or use the captions
          button during a conversation.</p>
      </details>
      <details>
        <summary>Why did the conversation stop?</summary>
        <p>A conversation lasts up to five minutes. When the host supports an extension, if <strong>Add 5 minutes</strong> appears
          during the final 30 seconds, tap it once to keep talking in the same conversation
          for up to ten minutes total. About 45 seconds of
          inactivity will still end the call.
          Leaving the app or web page, a phone call or a lost connection can also interrupt it. If available,
          tap Continue conversation to use recent context or Start fresh to clear it.</p>
      </details>
      <details>
        <summary>How do I personalize my briefing?</summary>
        <p>Use the optional voice interview or choose Set up manually. You can edit or delete preferences in About → Your Briefing. Preferences stay on the current iPhone or browser. The first three stories stay in place; broad location, profession, interests and goals help order the remaining stories in the shared edition. Only the resulting order, depth and available time guide personalized news sessions.</p>
      </details>
      <details>
        <summary>Why is refresh unavailable?</summary>
        <p>Everyone shares a briefing. The refresh control shows when the next update is available,
          usually five minutes after the last refresh. If the briefing does not load, check your
          connection and try again.</p>
      </details>
      <details>
        <summary>How do I check a story or report a mistake?</summary>
        <p>Choose Sources in a story to read the underlying reporting. AI summaries can be wrong.
          To flag a mistake, describe it in About → Report an issue. Include the headline and
          briefing date only if you want to share them.</p>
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
