import assert from 'node:assert/strict';
import test from 'node:test';
import { iphoneNavigation } from '../lib/iphone-navigation';

test('recognizes conversational standalone commands', () => {
  for (const phrase of ['All right, go back to all the stories', 'Yeah, go back to all the articles']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'show_stories', args: {} });
  }
  for (const phrase of ['okay, open up the story', 'yeah, open up the story', 'open it', 'open this one', 'could you open that article']) {
    assert.deepEqual(iphoneNavigation(phrase), { name: 'choose_story', args: {} });
  }
});

test('does not navigate for questions, negations, or requests with additional tasks', () => {
  for (const phrase of ['Did you open the story?', 'Do not open the story', 'Should I open it?', 'open the story and explain it', 'open', 'open the third story', 'what is that story about', 'go back and tell me more']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});
