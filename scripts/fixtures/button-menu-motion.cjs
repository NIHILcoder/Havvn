const assert = require('node:assert/strict');
const recordLens = require('./lens-review-output.cjs');

// Measure the painted plate, which moves independently of the menu's hit targets.
function readMenuGlassFrame(menu) {
  const { defaultView: view } = menu.ownerDocument;
  const optical = menu.hasAttribute('data-lens-tone');
  const topLayer = optical && menu.matches(':popover-open');
  const element = optical && !topLayer ? menu.querySelector('.glass-refraction') : menu;
  const style = view.getComputedStyle(element, topLayer ? '::backdrop' : null);
  const ink = menu.querySelector(':scope > .glass-menu-ink');
  const [top = 0, right = top, bottom = top, left = right] = style.clipPath.startsWith('inset(')
    ? style.clipPath.slice(6).split(' round ')[0].trim().split(/ +/).map(parseFloat) : [];
  const rect = topLayer ? { x: parseFloat(style.left), y: parseFloat(style.top), width: parseFloat(style.width), height: parseFloat(style.height) }
    : element.getBoundingClientRect();
  return {
    left: rect.x + left, top: rect.y + top, right: rect.x + rect.width - right, bottom: rect.y + rect.height - bottom,
    width: rect.width - left - right, height: rect.height - top - bottom, opacity: Number(style.opacity),
    inkOpacity: ink ? Number(view.getComputedStyle(ink).opacity) : null,
    thickness: Number(view.getComputedStyle(menu).getPropertyValue('--ap-menu-thickness')),
    optical,
  };
}

async function inspectButtonMenu(run, triggerSelector, menuSelector, realm = 'document', aboveBoundary) {
  const result = await run(`(async () => {
    const doc=${realm}, view=doc.defaultView;
    const trigger=doc.querySelector(${JSON.stringify(triggerSelector)});
    const position=trigger.getBoundingClientRect();
    if (position.top<0 || position.bottom>view.innerHeight || position.left<0 || position.right>view.innerWidth) {
      trigger.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    }
    trigger.focus({preventScroll:true});
    const source=trigger.getBoundingClientRect().toJSON();
    const flush=require(path.join(typeof fixtureRoot==='string'?fixtureRoot:root,'node_modules/react-dom')).flushSync;
    flush(()=>trigger.click());
    const menu=doc.querySelector(${JSON.stringify(menuSelector)});
    const animation=menu?.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
    if (!animation || menu.dataset.glassReveal!=='button') return {missing:true, button:trigger.getBoundingClientRect().toJSON(),
      menu:menu?.getBoundingClientRect().toJSON(), viewport:[view.innerWidth,view.innerHeight], pos:menu?.getAttribute('style')};
    animation.pause();
    const duration=animation.effect.getTiming().duration;
    for (let attempt=0; attempt<50 && !menu.hasAttribute('data-lens-tone'); attempt++) {
      await new Promise(resolve=>view.setTimeout(resolve,20));
    }
    const anchor=trigger.getBoundingClientRect().toJSON();
    const frame=${readMenuGlassFrame.toString()};
    const frames=[0,.23,.55,.99].map(time=>{
      animation.currentTime=duration*time;
      return frame(menu);
    });
    animation.currentTime=duration*.23;
    const left=parseFloat(menu.style.left), top=parseFloat(menu.style.top);
    const right=left+menu.offsetWidth, bottom=top+menu.offsetHeight;
    const above=bottom<=anchor.top+.5;
    const boundary=${JSON.stringify(aboveBoundary)};
    const upperEdge=boundary ? Math.min(anchor.top, doc.querySelector(boundary).getBoundingClientRect().top) : anchor.top;
    const limit={width:view.innerWidth,height:view.innerHeight};
    return {anchor,source,frames,left,top,right,bottom,above,limit,gap:above ? upperEdge-bottom : top-anchor.bottom,
      style:menu.getAttribute('style')};
  })()`);
  assert.ok(!result.missing, `${triggerSelector} has the expected reveal: ${JSON.stringify(result)}`);
  assert.ok(result.left >= 7 && result.right <= result.limit.width - 7 && result.top >= 7 &&
    result.bottom <= result.limit.height - 7 && Math.abs(result.gap - 8) < 1.5, JSON.stringify(result));
  const { anchor, frames } = result;
  const [start, growing, readable, settled] = frames;
  assert.ok(Math.abs((start.left + start.right - anchor.left - anchor.right) / 2) < 2 &&
    Math.abs((start.top + start.bottom - anchor.top - anchor.bottom) / 2) < 2 &&
    Math.abs(start.width - Math.min(anchor.width, result.right - result.left)) < 3 &&
    Math.abs(start.height - Math.min(anchor.height, result.bottom - result.top)) < 3 &&
    start.opacity < .1 && growing.opacity > .9, JSON.stringify(result));
  assert.ok(Math.min(growing.right, anchor.right) > Math.max(growing.left, anchor.left) &&
    Math.min(growing.bottom, anchor.bottom) > Math.max(growing.top, anchor.top), JSON.stringify(result));
  assert.ok(frames.slice(1).every((frame, index) => frame.thickness > frames[index].thickness &&
    frame.width >= frames[index].width && frame.height >= frames[index].height) &&
    Math.abs(settled.left - result.left) < 2 && Math.abs(settled.top - result.top) < 2, JSON.stringify(result));
  assert.ok(start.inkOpacity === 0 && growing.inkOpacity < readable.inkOpacity && readable.inkOpacity > .2 &&
    settled.inkOpacity > .95, 'Button menu labels fade in as the plate grows');
  return result;
}

module.exports = inspectButtonMenu;
module.exports.readMenuGlassFrame = readMenuGlassFrame;
module.exports.recordButtonMenu = async ({ run, selector, folder, file, capture }) => {
  let settled;
  await recordLens({ frames: 31, fps: 24, folder, file,
    capture: async index => {
      if (settled) return settled;
      const progress = Math.min(.999, Math.max(0, index - 2) / 12);
      await run(`(() => {
        const menu=document.querySelector(${JSON.stringify(selector)});
        const motion=menu.getAnimations().find(item=>item.effect.getKeyframes().some(frame=>'--ap-menu-thickness' in frame));
        motion.currentTime=motion.effect.getTiming().duration*${progress};
      })()`);
      const image = await capture();
      if (index === 14) settled = image;
      return image;
    } });
};
