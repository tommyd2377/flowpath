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
  for (const phrase of ['hey', 'do not open number five', 'should I open story 5', 'open story 5 and explain it', 'open number 21']) {
    assert.equal(iphoneNavigation(phrase), undefined, phrase);
  }
});
