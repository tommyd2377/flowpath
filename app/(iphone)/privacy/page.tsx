import Link from 'next/link';
import InformationPage, { ContactLink } from '../InformationPage';

export const metadata = {
  title: 'Privacy Policy | FlowPath News',
  description: 'How FlowPath News for iPhone handles story choices, voice conversations and privacy requests.',
};

export default function PrivacyPage() {
  return (
    <InformationPage title="Privacy policy">
      <time dateTime="2026-12-13">Effective December 13, 2026</time>
      <p>Thomas DeVito provides FlowPath News for iPhone and these help pages. You can browse
        the briefing without an account or microphone access. You decide whether to use AI
        story analysis and voice conversations.</p>

      <h2>Briefings and story choices</h2>
      <p>The app creates a random identifier for this installation. Your iPhone stores it along
        with your selected voice, caption setting and sharing permissions. Voice previews play
        on your phone.</p>
      <p>The app sends the identifier to FlowPath when it requests the briefing, including before
        you enable AI features. The briefing is shared across readers. FlowPath uses Google News
        feeds and OpenAI to organize public headlines. When you explore a story, FlowPath saves
        the headline, selected story and paths you visit in a hosted database under your
        installation identifier so you can continue exploring.</p>

      <h2>AI research and voice</h2>
      <p>With your permission, FlowPath sends the selected story, paths and relevant context to
        OpenAI for research, web searches and analysis. A safety identifier derived from your
        installation helps prevent abuse. Allowing voice also enables story analysis.</p>
      <p>Once you allow microphone access and start a conversation, your iPhone streams audio to
        OpenAI. OpenAI processes your speech, transcripts and questions to respond. FlowPath
        shares details such as the story, options and section in view so the voice can follow
        along. The app does not take screenshots or read other apps.</p>
      <p>Turning off captions hides the words on screen. Speech is still processed during the
        conversation. Tap the waveform again or leave the app to stop.</p>

      <h2>Service providers and retention</h2>
      <p>FlowPath does not save audio recordings or full conversation transcripts in its database.
        The app clears live captions when the session ends. A guest cookie used to manage voice
        access can last up to 30 days. FlowPath also uses session identifiers and usage counters
        to manage connections and limit abuse.</p>
      <p>Saved story and path selections have no automatic expiration and may remain until
        deleted. Some research records are eligible for cleanup after 90 days. Shared research
        results may be reused for other readers and can last longer.</p>
      <p>OpenAI has separate <a href="https://developers.openai.com/api/docs/guides/your-data">API
        data controls</a>. By default, its abuse monitoring logs may include content for up to
        30 days. Retention can vary by feature and configuration, and legal obligations may
        require longer retention.</p>
      <p>When you use the app or visit these pages, our hosting provider
        {' '}<a href="https://vercel.com/legal/privacy-policy">Vercel</a> processes technical
        information such as your IP address, device or browser information and request times
        to deliver and protect the service. Diagnostic log retention depends on the
        provider’s settings. News sources and other sites you open have their own policies.</p>
      <p>FlowPath News does not sell your data or track you across other companies’ apps and
        websites for advertising.</p>

      <h2>Your choices</h2>
      <p>In About, choose <strong>Withdraw voice permission</strong> or <strong>Withdraw all AI
        permissions</strong> to stop future sharing for those features. You can also disable
        microphone access in Settings → Privacy &amp; Security → Microphone. Withdrawing permission
        or deleting the app does not erase information already stored on the server.</p>

      <aside>
        <h2 id="requests">Access, correction or deletion</h2>
        <p>Before deleting the app, open About and find your support reference. Use the email
          address on the contact page below to send your request and that short reference.
          Please leave out recordings, transcripts and sensitive details.</p>
        <p>Thomas uses your contact details and reference to locate records, verify the request
          and respond. Additional verification may be needed. Without the reference, it may
          be difficult to identify your records.</p>
        <ContactLink />
      </aside>
      <p>For help with the app, see <Link href="/support">iPhone support</Link>.</p>
    </InformationPage>
  );
}
