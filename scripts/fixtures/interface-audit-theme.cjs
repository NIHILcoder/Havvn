const themes = [
  { name: 'dark', mode: 'dark' },
  { name: 'light', mode: 'light' },
  { name: 'crimson', mode: 'dark', profile: 'Crimson-Lens' },
  { name: 'spiral', mode: 'dark', profile: 'Spiral-Breakthrough' },
];

async function applyAuditTheme(run, theme) {
  return run(`(async () => {
    const config=${JSON.stringify(theme)}, repository=typeof fixtureRoot==='string'?fixtureRoot:root;
    const directory=path.join(repository,'themes');
    const use=(file)=>load(path.join(repository,file));
    const video=use('renderer/utils/appearance-video.ts');
    const library=use('renderer/utils/theme-library.ts');
    const {paintAppearance,installAppearanceMotion}=use('renderer/utils/appearance.ts');
    const {APPEARANCE_PRESETS}=use('shared/appearance.ts');
    const html=document.documentElement;
    let prefs={...APPEARANCE_PRESETS.lens,background:'living',motion:true};
    let palette;
    if (config.profile) {
      const {validateAppearanceProfile}=use('shared/appearance-profile.ts');
      const profile=validateAppearanceProfile(JSON.parse(fs.readFileSync(path.join(directory,config.profile+'.appearance.json'),'utf8')));
      if (!profile) throw Error('Invalid local profile '+config.profile);
      prefs=profile.appearance;palette=profile.theme;
      if (prefs.background==='video' && window.auditBackgroundProfile!==config.profile) {
        const clip=fs.readFileSync(path.join(directory,config.profile+'-Loop.mp4'));
        await video.saveBackgroundVideo(new Blob([clip],{type:'video/mp4'}));
        window.auditBackgroundProfile=config.profile;
      }
    } else if (config.palette) {
      const result=use('shared/theme.ts').validateTheme(JSON.parse(fs.readFileSync(path.join(directory,config.palette),'utf8')));
      if (!result.ok) throw Error('Invalid palette '+config.palette);
      palette=result.theme;
    }
    localStorage.setItem('theme',config.mode);
    html.style.cssText='';
    html.classList.toggle('dark',config.mode==='dark');
    html.classList.toggle('light',config.mode==='light');
    library.revertToBase();
    if (palette) library.previewTheme(palette,config.mode);
    if (!window.stopAuditVideo) window.stopAuditVideo=video.installAppearanceVideo(document);
    if (!window.stopAuditMotion) window.stopAuditMotion=installAppearanceMotion(document);
    paintAppearance(prefs);
    return {theme:html.dataset.theme,background:html.dataset.appBackground};
  })()`);
}

module.exports = { themes, applyAuditTheme };
