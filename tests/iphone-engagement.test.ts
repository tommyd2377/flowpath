import assert from 'node:assert/strict';
import test from 'node:test';
import { iphoneEngagement, isDeepStoryQuestion } from '../lib/iphone-engagement';

const headline = 'Congress debates the defense budget proposal';

test('analysis includes natural follow-ups without requiring an exact phrase', () => {
  for (const question of ['Go deeper', 'Can we dig a little deeper?', 'What are the broader implications?',
    'Why does that matter?', 'How will this affect commuters?', 'What could happen next?',
    'Compare their positions', 'What does it mean for renters?', 'Can you fact-check this?',
    'Stay here and explain the background', 'Look it up', 'Give me a year-by-year breakdown',
    'What if the bill fails?', 'What are the most likely scenarios?', 'How likely is a veto?',
    'What caused this?', 'What led to the strike?']) {
    assert.equal(isDeepStoryQuestion(question), true, question);
  }
  for (const question of ['Quick summary of the impact', 'How many seats?', 'What is on my screen?',
    'Give me more headlines', 'Who said that?', 'Show sources', 'How do I open this?',
    'Don’t go deeper', 'Do not research this', 'Why did you stop?']) {
    assert.equal(isDeepStoryQuestion(question), false, question);
  }
});

test('opens a focused story for deeper questions and research', () => {
  for (const text of ['Why did this happen?', 'Explain the background of this story',
    'Look up more about that article', 'Compare the defense budget with last year',
    'What are the implications of the defense budget?', 'Tell me more', 'Go deeper',
    'Look it up', 'What are its consequences?']) {
    assert.equal(iphoneEngagement(text, headline), 'deeper', text);
  }
});

test('opens sources for the focused story', () => {
  for (const text of ['Show me the sources', 'What sources report on this story?',
    'Find reporting on the defense budget', 'Who reported this?', 'Where did you get that?']) {
    assert.equal(iphoneEngagement(text, headline), 'sources', text);
  }
});

test('preserves explicit independent browsing and quick summaries', () => {
  for (const text of ["Don't open this story, explain the background",
    'Stay here and tell me more about this', 'Just a quick summary of this article',
    'Give me more headlines', 'A quick summary of this story', "Don't look it up"]) {
    assert.equal(iphoneEngagement(text, headline), 'stay', text);
  }
});

test('does not assume generic topics refer to the focused story', () => {
  for (const text of ['Explain inflation', 'What is the weather?', 'Open this story',
    'What is the defense budget?', 'Tell me more about this']) {
    assert.equal(iphoneEngagement(text), 'unspecified', text);
  }
  assert.equal(iphoneEngagement('Explain inflation', headline), 'unspecified');
  assert.equal(iphoneEngagement('What sources discuss inflation?', headline), 'unspecified');
  assert.equal(iphoneEngagement('What happened this week?', headline), 'unspecified');
  assert.equal(iphoneEngagement('Explain inflation this week', headline), 'unspecified');
});
