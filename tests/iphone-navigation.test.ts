import assert from 'node:assert/strict';
import test from 'node:test';
import { iphoneNavigation, storyReference, unansweredRequest, voiceCheckIn, wantsMoreHeadlines } from '../lib/iphone-navigation';

test('numbered story navigation and references reach story thirty', () => {
  for (const [phrase, number] of [['Open story 21', 21], ['Show me the twenty-first story', 21], ['Open article twenty five', 25], ['Open story thirty', 30], ['Open the thirtieth article', 30]] as const) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'choose_story', args: { number } });
  }
  assert.equal(storyReference('What changed in article twenty five?'), 25);
  assert.equal(storyReference('Tell me about the twenty-first story'), 21);
  assert.equal(iphoneNavigation('Open story 31'), undefined);
});

test('bare back keeps its destination contextual and respects negations', () => {
  for (const phrase of ['go back', 'Can you go back?', 'Oh, what happened? Can you go back?']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'go_back', args: {} });
  }
  for (const phrase of ['Do not go back', 'Do not go back. Can you go back?', 'Did you go back?', 'go back and explain it']) {
    assert.equal(iphoneNavigation(phrase), undefined);
  }
  assert.deepEqual(iphoneNavigation('Go back to all the headlines'), { name: 'show_stories', args: {} });
});

test('engagement recognizes a single numbered reference and avoids guessing between stories', () => {
  assert.equal(storyReference('Go deeper on story two'), 2);
  assert.equal(storyReference('Research the third story'), 3);
  assert.equal(storyReference('Show sources for headline number 12'), 12);
  assert.equal(storyReference('Compare story 1 and story 2'), undefined);
});

test('distinguishes hearing more headlines from scrolling or asking about a problem', () => {
  assert.equal(wantsMoreHeadlines('No, I mean, keep going. Give me more headlines'), true);
  assert.equal(wantsMoreHeadlines('Tell me a couple other headlines'), true);
  assert.equal(wantsMoreHeadlines('Scroll down to more headlines'), false);
  assert.equal(wantsMoreHeadlines("What's the problem?"), false);
  assert.equal(wantsMoreHeadlines('More headlines please'), true);
  assert.equal(wantsMoreHeadlines("Don't read me more headlines"), false);
  assert.equal(wantsMoreHeadlines('Let me read some other stories'), false);
});

test('distinguishes the main article, the list and independent reading', () => {
  for (const phrase of ['Okay. Please go back to the main story', 'No, I meant return to the article',
    'Go back to the story we were just reading', 'Take me back to the original article', 'Please put it back on my screen']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'return_to_story', args: {} }, phrase);
  }
  for (const phrase of ['Let me read some other stories', 'Just let me read on my own before I pick one', 'Let me browse', 'I want to read the headlines by myself']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'browse', args: {} }, phrase);
  }
  assert.deepEqual(iphoneNavigation('Please bring it up'), { name: 'choose_story', args: {} });
  assert.deepEqual(iphoneNavigation('Wait, scroll back up a little'), { name: 'scroll_page', args: { direction: 'up' } });
  assert.deepEqual(iphoneNavigation('Scroll back up to the top'), { name: 'scroll_page', args: { direction: 'top' } });
  for (const phrase of ['Do not go back to the story', 'Did you go back to the story?', 'Go back to the story and summarize it', 'Let me read you a quote', 'Why did you say "let me read"?']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});

test('spoken fillers and a separate preceding sentence permit a clear return command', () => {
  for (const phrase of [
    "[breath] You know let's go back to all the stories",
    'The previous topic was interesting. Yeah. Um, Yeah let’s go back to all the stories I said',
    'Okay, let us go back to the headlines',
    'Could you go back to all the stories?',
  ]) assert.deepEqual(iphoneNavigation(phrase), { name: 'show_stories', args: {} }, phrase);
  for (const phrase of [
    'Do not go back. Go back to all stories',
    'Did you go back? Go back to all stories',
    'She said "go back to all stories"',
    'Go back to all stories and open the first one',
    'Yeah um you know',
    'I wonder if we should go back to all stories',
    'Scroll down. Go back to all stories',
  ]) assert.equal(iphoneNavigation(phrase), undefined, phrase);
});

test('recognizes conversational corrections without accepting compound actions', () => {
  for (const phrase of [
    'Alright, I want another topic. Go back to the main headlines',
    'Did you hear me? I said take me back to the main headlines',
    '? Okay. Can you at least go back to all the articles',
    'Hey, could you please take me back to the main headlines?',
    '... Um, could you please return to the news stories?',
  ]) assert.deepEqual(iphoneNavigation(phrase), { name: 'show_stories', args: {} }, phrase);
  assert.deepEqual(iphoneNavigation('Please let me go back to the article'), { name: 'return_to_story', args: {} });
  assert.deepEqual(iphoneNavigation('Can I see your sources please?'), { name: 'scroll_page', args: { direction: 'section', section: 'EvidencePanel' } });
  for (const phrase of ['Did you hear me? Do not go back to the main headlines',
    'Did you go back? I said go back to the headlines',
    'Scroll up. Go back to the main headlines',
    'Go back to the main headlines and open story five']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});

test('check-ins preserve work without swallowing new questions or commands', () => {
  for (const text of ['Hi', 'Are you still listening?', '? Did you stop working?', 'I can’t hear you']) {
    assert.ok(voiceCheckIn(text, false), text);
  }
  for (const text of ['Any results?', 'What did you learn?', "I'm waiting for you. What did you find?"]) {
    assert.equal(voiceCheckIn(text, true), true, text);
    assert.equal(voiceCheckIn(text, false), false, text);
  }
  for (const text of ['Hey, go back', 'Hello, why is that?', 'What did you find about the storm?', '[sigh]']) {
    assert.equal(voiceCheckIn(text, true), false, text);
  }
  for (const text of ['[breath]', 'No', 'Can you go back and scroll down?', 'Please don’t search again']) {
    assert.equal(unansweredRequest(text), false, text);
  }
});

test('recognizes conversational standalone commands', () => {
  for (const phrase of ['All right, go back to all the stories', 'Yeah, go back to all the articles']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'show_stories', args: {} });
  }
  for (const phrase of ['okay, open up the story', 'yeah, open up the story', 'open it', 'open this one', 'could you open that article']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'choose_story', args: {} });
  }
});

test('does not navigate for questions, negations, or requests with additional tasks', () => {
  for (const phrase of ['Did you open the story?', 'Do not open the story', 'Should I open it?', 'open the story and explain it', 'open', 'what is that story about', 'go back and tell me more']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});


test('recognizes numbered story requests and conversational scrolling', () => {
  for (const phrase of ['Open up number five', 'No, I said open up number five', 'open story 5', 'please open #5', 'go to the fifth story']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'choose_story', args: { number: 5 } }, phrase);
  }
  for (let number = 1; number <= 20; number++) {
    assert.deepEqual(iphoneNavigation(`open story ${number}`), { name: 'choose_story', args: { number } });
  }
  assert.deepEqual(iphoneNavigation('Just scroll down'), { name: 'scroll_page', args: { direction: 'down' } });
  assert.deepEqual(iphoneNavigation('Scroll back to the top'), { name: 'scroll_page', args: { direction: 'top' } });
  for (const phrase of ['hey', 'do not open number five', 'should I open story 5', 'open story 5 and explain it', 'open number 31']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});
