(() => {
  function normalize(value) {
    if (typeof value !== 'string') return null;
    const match = /^([a-z]{2})(?:[-_][a-z0-9]+)*$/i.exec(value.trim());
    return match ? match[1].toLowerCase() : null;
  }

  function audioTrackLanguage(track) {
    try {
      const match = /"id":"([a-z]{2}(?:-[a-z0-9]+)*)\.\d+"/i.exec(JSON.stringify(track));
      return normalize(match?.[1]);
    } catch {
      return null;
    }
  }

  function audioLanguage(response, activeTrack) {
    const captions = response?.captions?.playerCaptionsTracklistRenderer;
    const track = captions?.audioTracks?.[captions.defaultAudioTrackIndex || 0];
    const trackId = typeof track?.audioTrackId === 'string' ? track.audioTrackId.split('.')[0] : null;
    const trackLang = audioTrackLanguage(activeTrack) || normalize(trackId);
    if (trackLang) return trackLang;
    for (const caption of captions?.captionTracks || []) {
      const language = caption?.kind === 'asr' && normalize(caption.languageCode);
      if (language) return language;
    }
    const microformat = response?.microformat?.playerMicroformatRenderer;
    return normalize(microformat?.defaultAudioLanguage) || normalize(response?.videoDetails?.defaultAudioLanguage);
  }

  globalThis.ST_YtLang = { audioLanguage };
  if (typeof module !== 'undefined') module.exports = { audioLanguage };
})();
