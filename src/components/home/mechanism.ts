import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeScope } from "./scope";

const tau = 2 * Math.PI;

// Batch rigid parts with the same finish. Moving parts retain their own axes.
function batch(group: T.Group) {
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  for (const child of [...group.children]) {
    if (!(child instanceof T.Mesh) || child.material.map) continue;
    child.updateMatrix();
    const source = child.geometry as T.BufferGeometry;
    const geo = source.index ? source.toNonIndexed() : source;
    geo.applyMatrix4(child.matrix);
    if (!parts.has(child.material)) parts.set(child.material, []);
    parts.get(child.material)!.push(geo);
    group.remove(child);
    if (geo !== source) source.dispose();
  }
  for (const [material, items] of parts) {
    const mesh = new T.Mesh(mergeGeometries(items), material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    items.forEach(item => item.dispose());
  }
}

export function buildMechanism() {
  const body = new T.Group();
  const finish = (color: number, metalness = .84, roughness = .32) =>
    new T.MeshStandardMaterial({color, metalness, roughness});
  const brass = finish(0xc88b39);
  const gold = finish(0xffcf74, .89, .24);
  const copper = finish(0xc56938, .78, .31);
  const bronze = finish(0x674323, .76, .42);
  const enamel = finish(0x233d36, .47, .31);
  const edge = finish(0x182421, .43, .48);
  const black = finish(0x0b100f, .15, .6);
  const lime = new T.MeshBasicMaterial({color:0xc1ff43});

  function part(geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, group = body) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }
  function box(w: number, h: number, d: number, r: number, mat: T.Material, x: number, y: number, z: number, group = body) {
    return part(r ? new RoundedBoxGeometry(w,h,d,2,r) : new T.BoxGeometry(w,h,d), mat, x,y,z,group);
  }
  function drum(r: number, h: number, mat: T.Material, x: number, y: number, z: number, group = body) {
    return part(new T.CylinderGeometry(r,r,h,r > 1 ? 96 : r > .2 ? 48 : 14),mat,x,y,z,group);
  }
  function ring(r: number, w: number, mat: T.Material, x: number, y: number, z: number, group = body) {
    const mesh = part(new T.TorusGeometry(r,w,10,r > 1 ? 96 : 48),mat,x,y,z,group);
    mesh.rotation.x = -Math.PI/2;
  }
  function bolt(x: number, y: number, z: number) {
    drum(.062,.035,bronze,x,y,z);
    drum(.05,.024,gold,x,y+.022,z);
    box(.084,.004,.012,0,bronze,x,y+.035,z).rotation.y = (x + z) * 4;
  }
  // Layered case, brass rails and slotted front fascia.
  box(5.18,.32,3.46,.16,edge,0,-.46,0);
  box(5.29,.13,3.59,.062,brass,0,-.33,0);
  box(5.34,.68,3.64,.21,enamel,0,0,0);
  box(5.29,.075,3.59,.036,gold,0,.24,0);
  box(5.16,.125,3.46,.06,edge,0,.318,0);
  box(5.04,.08,3.35,.04,enamel,0,.375,0);
  for (const x of [-2.36,2.35]) {
    for (const z of [-1.48,1.48]) bolt(x,.424,z);
    box(.22,.48,.09,.04,brass,x,-.036,1.807);
    for (const y of [-.17,.09]) drum(.052,.04,bronze,x,y,1.86).rotation.x = Math.PI/2;
  }
  box(2.22,.385,.06,.03,bronze,-.99,-.026,1.816);
  box(2.15,.32,.055,.027,black,-.99,-.026,1.838);
  for (let i=0;i<19;i++) box(.052,.32,.05,.015,brass,-1.975+i*.11,-.026,1.874).rotation.z = -.14;
  for (let i=0;i<12;i++) box(.14,.44,.07,.03,bronze,2.645,-.02,-.58+i*.105);
  for (const x of [.41,.66,.91]) {
    drum(.092,.07,brass,x,-.018,1.83).rotation.x = Math.PI/2;
    drum(.056,.06,x === .91 ? lime : black,x,-.018,1.86).rotation.x = Math.PI/2;
  }

  // Circular glass CRT recessed inside a turned metal bezel.
  const cx = -.81;
  drum(1.73,.12,black,cx,.448,0);
  drum(1.697,.17,bronze,cx,.527,0);
  ring(1.662,.05,gold,cx,.59,0);
  drum(1.636,.1,brass,cx,.62,0);
  for (let i=0;i<12;i++) bolt(cx + 1.562*Math.sin(tau*i/12),.676,1.562*Math.cos(tau*i/12));
  ring(1.464,.046,gold,cx,.68,0);
  ring(1.391,.064,black,cx,.659,0);
  ring(1.338,.019,copper,cx,.665,0);
  const scope = makeScope();
  const display = new T.CanvasTexture(scope.canvas);
  display.colorSpace = T.SRGBColorSpace;
  display.generateMipmaps = false;
  display.minFilter = T.LinearFilter;
  part(new T.CircleGeometry(1.344,96),new T.MeshBasicMaterial({ map:display }),cx,.672,0).rotation.x = -Math.PI/2;

  // Fluted channel selector with a mechanical index and rotating pointer.
  const knob = new T.Group();
  knob.position.set(1.62,.5,-.84);
  body.add(knob);
  drum(.669,.115,black,1.62,.46,-.84);
  ring(.607,.036,brass,1.62,.52,-.84);
  for (let i=-6;i<=6;i++) {
    const a = i * .245;
    box(.024,.02,.085,0,i%5 ? brass : lime,1.62 + .528*Math.sin(a),.525,-.84 - .528*Math.cos(a)).rotation.y = -a;
  }
  drum(.442,.36,bronze,0,.183,0,knob);
  for (let i=0;i<42;i++) {
    const a = i*tau/42;
    box(.033,.271,.053,0,brass,.44*Math.sin(a),.201,.44*Math.cos(a),knob).rotation.y = a;
  }
  drum(.445,.083,brass,0,.371,0,knob);
  ring(.414,.032,gold,0,.41,0,knob);
  drum(.371,.065,edge,0,.418,0,knob);
  ring(.255,.009,brass,0,.453,0,knob);
  box(.043,.024,.19,.01,lime,0,.46,-.322,knob);
  drum(.077,.034,brass,0,.46,0,knob);
  batch(knob);

  // Two open-work spur gears with a common pitch, on dark inset bearings.
  function cog(x: number, z: number, teeth: number, mat: T.Material) {
    const axis = new T.Group();
    axis.position.set(x,.552,z);
    body.add(axis);
    const r = teeth * .023;
    drum(r+.065,.045,black,x,.44,z);
    ring(r+.064,.022,bronze,x,.465,z);
    const outline = new T.Shape();
    for (let i=0; i<teeth; i++) {
      for (const [step,radius] of [[0,r-.037],[.15,r+.035],[.47,r+.035],[.62,r-.037]]) {
        const a = (i+step)*tau/teeth;
        const px = Math.cos(a)*radius, py = Math.sin(a)*radius;
        if (!i && !step) outline.moveTo(px,py);
        else outline.lineTo(px,py);
      }
    }
    outline.closePath();
    for (let i=0;i<6;i++) {
      const a = i*tau/6;
      const hole = new T.Path();
      hole.absarc(r*.56*Math.sin(a),r*.56*Math.cos(a),r*.177,0,tau,true);
      outline.holes.push(hole);
    }
    const geom = new T.ExtrudeGeometry(outline,{depth:.063,bevelThickness:.009,bevelSize:.008,bevelSegments:1,curveSegments:6});
    part(geom,mat,0,-.03,0,axis).rotation.x = -Math.PI/2;
    drum(r*.32,.106,bronze,0,0,0,axis);
    drum(r*.216,.14,gold,0,0,0,axis);
    box(r*.32,.006,.025,0,bronze,0,.071,0,axis);
    batch(axis);
    return axis;
  }
  const large = cog(1.41,.512,20,brass);
  const small = cog(2.103,.156,14,copper);

  // Bent copper conduits with brass compression fittings.
  function pipe(points: number[][], radius: number) {
    const path = new T.CatmullRomCurve3(points.map(([x,y,z]) => new T.Vector3(x,y,z)));
    part(new T.TubeGeometry(path,48,radius,12,false),copper,0,0,0);
    for (const [x,y,z] of [points[0],points[points.length-1]]) {
      drum(radius*1.61,.15,bronze,x,y,z);
      drum(radius*1.34,.045,gold,x,y+.083,z);
    }
  }
  pipe([[2.39,.46,-1.09],[2.46,.72,-1.09],[2.83,.69,-1.09],[2.94,.47,-1.04],
    [2.94,.46,.94],[2.78,.62,1.06],[2.4,.66,1.06],[2.32,.46,1.06]],.077);
  for (const z of [-.77,.68]) drum(.116,.134,brass,2.94,.46,z).rotation.x = Math.PI/2;
  pipe([[.62,.46,1.35],[.62,.69,1.35],[.81,.76,1.35],[1.87,.76,1.35],[2.04,.69,1.35],[2.04,.46,1.35]],.058);
  for (const x of [.89,1.73]) drum(.093,.124,brass,x,.76,1.35).rotation.z = Math.PI/2;

  // A real raised front badge; only the lettering is a decal.
  const plate = document.createElement("canvas");
  plate.width = 512;
  plate.height = 128;
  const ctx = plate.getContext("2d")!;
  ctx.fillStyle="#14211b";
  ctx.fillRect(0,0,512,128);
  ctx.fillStyle="#ffd78e";
  ctx.font="bold 76px monospace";
  ctx.textAlign="center";
  ctx.fillText("QB – 01",256,90);
  const label = new T.CanvasTexture(plate);
  label.colorSpace = T.SRGBColorSpace;
  box(.94,.313,.06,.03,brass,1.655,-.026,1.842);
  part(new T.PlaneGeometry(.85,.226),new T.MeshBasicMaterial({map:label}),1.655,-.026,1.876);
  batch(body);
  return { body, knob, large, small, display, scope, label };
}
