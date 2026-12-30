import Link from 'next/link';
import InformationPage, { ContactLink } from '../InformationPage';

export const metadata = {
  title: 'Privacy Policy | FlowPath News',
  description: 'How FlowPath News on the web and iPhone handles story choices, voice conversations and privacy requests.',
};

export default function PrivacyPage() {
  return (
    <InformationPage title="Privacy policy">
      <time dateTime="2026-12-30">Updated December 30, 2026</time>
      <p>Thomas DeVito provides FlowPath News on the web and iPhone, and these help pages. You can browse
        the briefing without an account or microphone access. You decide whether to use AI
        story analysis and voice conversations.</p>

      <h2>Briefings and story choices</h2>
      <p>The app creates a random identifier for this installation. Your iPhone stores it along
        with your selected voice, caption setting and sharing permissions. Voice previews play
        on your phone. The web app saves its identifier, voice, captions, appearance and sharing permissions in browser storage. Web voice previews also play locally.</p>
      <p>The app sends the identifier to FlowPath when it requests the briefing, including before
        you enable AI features. The briefing is shared across readers. FlowPath uses NewsCatcher to retrieve current news metadata and generated summaries, and OpenAI to organize and rewrite a shared briefing. Your saved profile is not sent to either service for this shared selection. When you explore a story, FlowPath saves
        the headline, selected story and paths you visit in a hosted database under your
        installation identifier so you can continue exploring.</p>
      <p>The optional voice interview uses OpenAI to process what you say. Your saved briefing
        preferences stay on your iPhone, or in local browser storage when using the web app. Each uses them locally to order the stories. For a
        personalized news conversation, it sends the story order, preferred depth and available
        time to FlowPath. You can edit or delete your preferences in About → Your Briefing.</p>

      <h2>AI research and voice</h2>
      <p>With your permission, FlowPath sends the selected story, paths and relevant context to
        OpenAI for research, web searches and analysis. A safety identifier derived from your
        installation helps prevent abuse. Allowing voice also enables story analysis.</p>
      <p>Once you allow microphone access and start a conversation, your iPhone or browser streams audio to
        OpenAI. OpenAI processes your speech, transcripts and questions to respond. FlowPath
        shares details such as the story, options and section in view so the voice can follow
        along. The app does not take screenshots or read other apps or browser tabs.</p>
      <p>Turning off captions hides the words on screen. Speech is still processed during the
        conversation. Tap the waveform again or leave the app or web page to stop. Your phone or web page keeps recent
        dialogue in memory for up to five minutes after a news conversation. Continue conversation
        shares that context again. Start fresh clears it. On the web, this dialogue is not saved in browser storage and closes with the page. Withdrawing AI permission also clears it.</p>

      <h2>Optional issue reports</h2>
      <p>During a news conversation, your phone or web page keeps up to 90 seconds of technical activity in
        memory, such as speech detection, playback, screen changes and connection errors.
        You can review recent activity for up to 90 seconds after the call. Marking an issue
        keeps a snapshot with up to ten more seconds of events. Up to five marks stay in memory
        until you discard them, withdraw permission, or the app process or web page ends. Interviews are excluded.</p>
      <p>The preview shows the category, your note and optional technical details, including
        app and iOS versions on iPhone, or event times and actions on the web. The app doesn’t attach audio, transcripts, screenshots, headlines,
        briefing preferences or device identifiers. Anything you type in the note is included.
        Marking an issue doesn’t send a report. You can remove technical details before sharing.</p>
      <p>If you send a report by email, Thomas receives the message, your sender address and any
        signature. He uses them to investigate problems and respond to you. Email copies may remain
        in mailboxes after you remove a mark. To request deletion, contact Thomas from the address
        you used to send the report. Your mail provider’s own policies apply.</p>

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
      <p><a href="https://vercel.com/legal/privacy-policy">Vercel</a> hosts the website,
        the story service and voice connections for older web and iPhone clients.
        From version 1.1, <a href="https://cloud.google.com/terms/cloud-privacy-notice">Google Cloud</a> manages
        voice session connections for the current web app and iPhone app. Microphone audio goes directly to OpenAI. These providers
        process technical information such as your IP address, device or browser information
        and request times to deliver and protect the service. Diagnostic log retention depends on the
        provider’s settings. News sources and other sites you open have their own policies.</p>
      <p>FlowPath News does not sell your data or track you across other companies’ apps and
        websites for advertising.</p>

      <h2>Your choices</h2>
      <p>In About, choose <strong>Withdraw voice permission</strong> or <strong>Withdraw all AI
        permissions</strong> to stop future sharing for those features. You can also disable
        microphone access in Settings → Privacy &amp; Security → Microphone. Withdrawing permission
        or deleting the app does not erase information already stored on the server. On the web you can also revoke microphone access through your browser’s site permissions. Clearing browser site data removes saved preferences and the local support reference; save the reference first if you need help with server records.</p>

      <aside>
        <h2 id="requests">Access, correction or deletion</h2>
        <p>Before deleting the app, open About and find your support reference. Email your
          request and that short reference to FlowPath News support below.
          Please leave out recordings, transcripts and sensitive details.</p>
        <p>Thomas uses your contact details and reference to locate records, verify the request
          and respond. Additional verification may be needed. Without the reference, it may
          be difficult to identify your records.</p>
        <ContactLink />
      </aside>
      <p>For help with the app, see <Link href="/support">support</Link>.</p>
    </InformationPage>
  );
}
