// Test provider: Big Buck Bunny (2008), © Blender Foundation / www.bigbuckbunny.org.
// Creative Commons Attribution 2.5. Official source: https://peach.blender.org/download/
module.exports.getStreams = async function (tmdbId, mediaType) {
    if (String(tmdbId) !== "10378" || mediaType !== "movie") return [];
    return [{
        name: "ARVIO Local Demo",
        title: "Big Buck Bunny — Blender Foundation (CC BY 2.5)",
        provider: "ARVIO Local Demo",
        quality: "180p",
        url: "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4"
    }];
};
