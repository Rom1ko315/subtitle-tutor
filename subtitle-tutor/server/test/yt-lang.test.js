'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { audioLanguage } = require('../../extension/lib/yt-lang');

const withCaptions = (renderer) => ({ captions: { playerCaptionsTracklistRenderer: renderer } });

test('a single audio track uses auto-caption language ahead of authored captions and metadata', () => {
  const response = {
    ...withCaptions({
      audioTracks: [{ captionTrackIndices: [0, 1] }],
      captionTracks: [{ languageCode: 'ru' }, { languageCode: 'en-US', kind: 'asr' }],
    }),
    videoDetails: { defaultAudioLanguage: 'es' },
  };
  assert.equal(audioLanguage(response), 'en');
});

test('active and default multi-track IDs take precedence over auto-captions', () => {
  const response = withCaptions({
    defaultAudioTrackIndex: 1,
    audioTracks: [{ audioTrackId: 'de.1' }, { audioTrackId: 'Es-419.2' }],
    captionTracks: [{ languageCode: 'en', kind: 'asr' }],
  });
  assert.equal(audioLanguage(response, { audioTrack: { id: 'fr-CA.3' } }), 'fr');
  assert.equal(audioLanguage(response), 'es');
});

test('metadata audio language falls back from microformat to video details', () => {
  const response = {
    microformat: { playerMicroformatRenderer: { defaultAudioLanguage: 'PT_br' } },
    videoDetails: { defaultAudioLanguage: 'JA' },
  };
  assert.equal(audioLanguage(response), 'pt');
  assert.equal(audioLanguage({ ...response, microformat: {} }), 'ja');
});

test('missing audio language and authored captions alone yield null', () => {
  assert.equal(audioLanguage(withCaptions({ captionTracks: [{ languageCode: 'en' }] })), null);
  assert.equal(audioLanguage(null), null);
});
