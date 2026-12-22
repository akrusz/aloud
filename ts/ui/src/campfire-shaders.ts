/**
 * The campfire's shaders (campfire.ts, WebGL2). World units are 100 css px at
 * scale 1: x across, y up, z toward the viewer, the ground at y 0 and the fire
 * at the origin, seen from CAMERA_PITCH above.
 *
 * WOOD draws the pieces of wood, the coals and the ground once per level into
 * three textures, by marching rays; FIRE lights those every frame and lays the
 * flames over them. The rest is a small fluid simulation for the flames.
 */

export const MAX_WOOD = 10;
export const MAX_SOURCES = 28;
export const MAX_STROKES = 4;
/** The camera's angle down, radians, and its distance from the fire. */
export const CAMERA_PITCH = 0.31;
export const CAMERA_FAR = 11;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
`;

const NOISE = `
float hash(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
vec3 hash3(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+17.1;a*=.5;}return s;}
`;

export const VERT = `#version 300 es
in vec2 p;out vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}`;

/** What both WOOD and FIRE need to turn a pixel into a ray: `view` is the
 *  canvas in world units, and where on it the fire's foot stands. */
const CAMERA = `
uniform vec4 view;
const float PITCH=${CAMERA_PITCH.toFixed(4)},FAR=${CAMERA_FAR.toFixed(1)};
const vec3 BACK=vec3(0.,sin(PITCH),cos(PITCH)),UP=vec3(0.,cos(PITCH),-sin(PITCH));
void ray(vec2 at,out vec3 ro,out vec3 rd){vec2 q=at*view.xy-view.zw;ro=BACK*FAR;rd=normalize(-BACK*FAR+vec3(q.x,0.,0.)+UP*q.y);}
`;

export const WOOD =
    HEAD +
    NOISE +
    CAMERA +
    `
uniform int count;
uniform vec4 A[${MAX_WOOD}];   // one end, and the radius there
uniform vec4 B[${MAX_WOOD}];   // the other end, and the radius there
uniform vec4 C[${MAX_WOOD}];   // the bend, and a seed
uniform float bedR;            // the coals' radius
layout(location=0) out vec4 g0; // normal, distance
layout(location=1) out vec4 g1; // colour, how solid
layout(location=2) out vec4 g2; // how far from the fire, cracks, open to the sky, open to the fire

// Blocks of char, longer along the grain: (distance to the crack, block id).
vec2 blocks(vec3 p){
  vec3 i=floor(p),f=fract(p);float a=9.,b=9.,id=0.;
  for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec3 o=vec3(x,y,z);vec3 h=hash3(i+o);float d=length(o+h*.85-f);
    if(d<a){b=a;a=d;id=h.x;}else if(d<b)b=d;}
  return vec2(b-a,id);}

float reach(vec3 p){return length(p.xz*vec2(1.,1.15))/max(.12,bedR);}

// A piece of wood's own frame: along it, and out from its middle.
void frame(int i,vec3 p,out float h,out float L,out vec3 q,out float r){
  vec3 ba=B[i].xyz-A[i].xyz;L=length(ba);vec3 ax=ba/L;vec3 pa=p-A[i].xyz;h=dot(pa,ax);
  float s=clamp(h/L,0.,1.);q=pa-ax*h-C[i].xyz*4.*s*(1.-s);r=mix(A[i].w,B[i].w,s);}

float relief(int i,vec3 p,float h,vec3 q,float r,out float crack){
  float seed=C[i].w;vec3 n=q/max(1e-3,length(q));
  float big=smoothstep(.05,.16,r);
  // Bark: furrows along the grain, broken across it now and then.
  vec3 k=vec3(h*2.6/(.35+r*2.),n.yz*(2.2+7.*r)+n.x*1.7)+seed*13.;
  float w=fbm(k*vec3(.6,1.,1.)+3.)*1.6;
  float furrow=1.-abs(2.*noise(k*vec3(.55,1.7,1.7)+w)-1.);
  float bark=.6*furrow+.4*fbm(k*vec3(1.6,3.,3.));
  // Char: blocks split by cracks.
  float c=1.-smoothstep(.75,1.25,reach(p)+.7*(fbm(p*3.+seed)-.5));
  crack=0.;float d=mix(.2,.24,big)*r*(bark-.55);
  if(c>.01){
    vec3 at=p*3.7+seed;vec3 bent=vec3(noise(at),noise(at+7.),noise(at+13.))-.5;
    vec2 v=blocks(vec3(h*mix(11.,5.4,big),q*mix(20.,15.,big))+bent*1.5+seed*7.);
    float fine=noise(vec3(h*40.,q*70.)+seed);
    crack=(1.-smoothstep(.0,.16+.12*noise(p*5.+seed),v.x))*c;
    d=mix(d,r*(.12*smoothstep(0.,.26,v.x)-.09+.1*v.y+.03*fine),c);
  }
  return d;}

float wood(int i,vec3 p,out float crack,out float cap){
  float h,L,r;vec3 q;frame(i,p,h,L,q,r);
  float d=length(q)-r,e=max(-h,h-L);crack=0.;
  cap=step(d+.012,e);
  if(max(d,e)>.09+r*.2)return max(d,e)-.03-r*.12;
  // A sawn end, a little uneven.
  e+=.014*noise(vec3(q*26.)+C[i].w)*smoothstep(.04,.12,r);
  d-=relief(i,p,h,q,r,crack);
  float o=min(.02,r*.25);vec2 w=vec2(d,e)+o;return min(max(w.x,w.y),0.)+length(max(w,0.))-o;}

// The ground: earth and grit, and the bed of coals heaped on it.
float ground(vec3 p,out float crack){
  crack=0.;if(p.y>.3)return p.y-.16;float g=.05*fbm(vec3(p.xz*2.3,1.))+.012*noise(vec3(p.xz*21.,4.));
  float m=1.-smoothstep(.45,1.1,reach(p)+.35*(noise(vec3(p.xz*3.1,9.))-.5));
  if(m>0.){vec2 v=blocks(vec3(p.x*11.+.8*noise(p*6.),2.3,p.z*9.5));
    crack=(1.-smoothstep(.05,.38,v.x))*m;
    g+=m*(.05+.085*smoothstep(0.,.5,v.x)*(.5+v.y))*min(1.,bedR*2.4);}
  return p.y+.05-g;}

float map(vec3 p,out int id,out float crack,out float cap){
  float c0,k0;float d=ground(p,crack);id=-1;cap=0.;
  for(int i=0;i<count;i++){float e=wood(i,p,c0,k0);if(e<d){d=e;id=i;crack=c0;cap=k0;}}
  return d;}
float mapd(vec3 p){int i;float a,b;return map(p,i,a,b);}

void main(){
  vec3 ro,rd;ray(uv,ro,rd);
  float t=FAR-3.2,d=0.,near=9.;int id=-1;float crack,cap;bool hit=false;
  for(int i=0;i<110;i++){d=map(ro+rd*t,id,crack,cap);if(d<.0012){hit=true;break;}t+=d*.62;if(t>FAR+7.)break;}
  if(!hit&&t>FAR+7.){g0=vec4(0.,1.,0.,99.);g1=vec4(0.);g2=vec4(1.,0.,1.,0.);return;}
  vec3 p=ro+rd*t;vec2 e=vec2(.0035,-.0035);
  vec3 n=normalize(e.xyy*mapd(p+e.xyy)+e.yyx*mapd(p+e.yyx)+e.yxy*mapd(p+e.yxy)+e.xxx*mapd(p+e.xxx));
  float ao=0.;for(int i=1;i<=5;i++){float s=.035*float(i*i)*.6;ao+=(s-mapd(p+n*s))/s;}ao=clamp(1.-ao*.21,0.,1.);
  // How much of the fire's light gets here: a soft shadow toward its heart.
  vec3 heart=vec3(0.,.62+bedR*.35,.12);vec3 l=heart-p;float far=length(l);l/=far;float sh=1.;
  float s=.03;for(int i=0;i<26;i++){float m=mapd(p+n*.012+l*s);sh=min(sh,7.*m/s);s+=clamp(m,.02,.16);if(sh<.01||s>far-.25)break;}
  sh=clamp(sh,0.,1.);
  float where=reach(p);vec3 col;
  if(id<0){
    float grit=noise(vec3(p.xz*34.,2.)),f=fbm(vec3(p.xz*5.,7.));
    col=mix(vec3(.105,.072,.047),vec3(.2,.145,.1),f)*(.7+.5*grit);
    col=mix(col,vec3(.3,.27,.24)*(.6+.6*f),smoothstep(1.5,.7,where+.5*(f-.5))*.75);
    // Coals: black, dusted with ash on top.
    float m=1.-smoothstep(.55,1.05,where);
    col=mix(col,mix(vec3(.03,.025,.023),vec3(.3,.27,.25),smoothstep(.6,.97,n.y)*smoothstep(.45,.75,noise(p*13.+4.))),m);
  }else{
    float h,L,r;vec3 q;frame(id,p,h,L,q,r);float seed=C[id].w;
    float big=smoothstep(.05,.16,r);
    float f=fbm(vec3(h*3.,q*14.)+seed),g=fbm(vec3(h*1.1,q*4.)+seed+9.);
    vec3 bark=mix(vec3(.115,.07,.042),vec3(.34,.225,.14),smoothstep(.25,.8,f));
    bark=mix(bark,vec3(.3,.27,.215),smoothstep(.5,.75,g)*.5*big);
    col=bark;
    if(cap>.5&&r>.05){
      // The sawn face: rings, darker at the heart, a rim of bark, cracks out from the middle.
      float o=length(q)/r+.05*noise(vec3(q*9.)+seed);
      float ring=.5+.5*sin(o*r*150.+4.*noise(vec3(q*5.)+seed));
      vec3 face=mix(vec3(.62,.41,.235),vec3(.44,.265,.14),ring*.55);
      face*=mix(.72,1.05,smoothstep(0.,.55,o));
      vec3 n1=normalize(q+1e-4);float ang=atan(dot(n1,vec3(0.,1.,0.)),n1.x+n1.z);
      float split=smoothstep(.985,1.,sin(ang*3.+seed*5.+noise(vec3(o*3.,seed,1.))*1.4))*smoothstep(.95,.2,o);
      face*=1.-.75*split;
      col=mix(face,bark*.8,smoothstep(.84,.92,o));
    }
  }
  g0=vec4(n,t);
  float edge=1.-smoothstep(1.7,3.,length(vec2(p.x,p.z*1.1)));
  g1=vec4(col,id<0?.5*edge:1.);
  g2=vec4(min(1.,where/4.),crack,ao,sh);
}`;

/** Wind, heat rising, swirl, a pointer's strokes, over the air's own motion. */
export const AIR =
    HEAD +
    NOISE +
    `
uniform sampler2D air,smoke,src;uniform vec2 dom,texel;uniform float dt,lift,t,swirl,rough,wind;uniform vec2 up;
uniform vec4 S[${MAX_STROKES}];uniform vec4 V[${MAX_STROKES}];uniform int strokes;
out vec4 o;
float curl(vec2 u){return texture(air,u+vec2(texel.x,0.)).y-texture(air,u-vec2(texel.x,0.)).y-texture(air,u+vec2(0.,texel.y)).x+texture(air,u-vec2(0.,texel.y)).x;}
void main(){
  vec2 v=texture(air,uv).xy;v=texture(air,uv-dt*v/dom).xy;v*=exp(-dt*.6);
  vec4 s=texture(smoke,uv),q=texture(src,uv);float T=max(s.r,s.g);
  v+=dt*lift*up*(T*(.6+.4*T)+.2*s.b);
  float c=curl(uv);
  vec2 g=vec2(abs(curl(uv+vec2(0.,texel.y)))-abs(curl(uv-vec2(0.,texel.y))),abs(curl(uv-vec2(texel.x,0.)))-abs(curl(uv+vec2(texel.x,0.))));
  v+=dt*swirl*c*g/(length(g)+1e-3);
  vec2 p=uv*dom;vec3 n=vec3(p*2.3-up*t*1.3,t*.9);
  vec2 r=vec2(noise(n+vec3(0.,.3,0.))-noise(n-vec3(0.,.3,0.)),noise(n-vec3(.3,0.,0.))-noise(n+vec3(.3,0.,0.)));
  v+=dt*rough*r*(.15+T);
  v.x+=dt*wind*(.4+.6*smoothstep(0.,1.6,p.y));
  v+=up*(q.r+q.g)*dt*2.2;
  for(int i=0;i<strokes;i++){vec2 a=S[i].xy,b=S[i].zw,d=b-a;float k=clamp(dot(p-a,d)/max(1e-5,dot(d,d)),0.,1.);
    float w=exp(-dot(p-a-d*k,p-a-d*k)/V[i].z);v+=(V[i].xy-v*.4)*w*V[i].w;}
  o=vec4(clamp(v,-12.,12.),0.,1.);}`;

export const DIVERGE =
    HEAD +
    `
uniform sampler2D air,smoke;uniform vec2 texel;uniform float swell;out vec4 o;
void main(){float d=.5*(texture(air,uv+vec2(texel.x,0.)).x-texture(air,uv-vec2(texel.x,0.)).x+texture(air,uv+vec2(0.,texel.y)).y-texture(air,uv-vec2(0.,texel.y)).y);
  vec4 s=texture(smoke,uv);o=vec4(d-swell*smoothstep(.55,1.,max(s.r,s.g)),0.,0.,1.);}`;

/** Two rounds of the pressure in one pass, since a pass costs more than what is
 *  read in it. The ground is a wall; the other sides are open. */
export const PRESS =
    HEAD +
    `
uniform sampler2D press,div;uniform vec2 texel;out vec4 o;
bool open(vec2 u){return u.x<0.||u.x>1.||u.y>1.;}
float P(vec2 u){return open(u)?0.:texture(press,u).x;}
float Q(vec2 u){if(open(u))return 0.;u.y=max(u.y,.5*texel.y);
  return (P(u+vec2(texel.x,0.))+P(u-vec2(texel.x,0.))+P(u+vec2(0.,texel.y))+P(u-vec2(0.,texel.y))-texture(div,u).x)*.25;}
void main(){o=vec4((Q(uv+vec2(texel.x,0.))+Q(uv-vec2(texel.x,0.))+Q(uv+vec2(0.,texel.y))+Q(uv-vec2(0.,texel.y))-texture(div,uv).x)*.25,0.,0.,1.);}`;

export const PROJECT =
    HEAD +
    `
uniform sampler2D press,air;uniform vec2 texel;out vec4 o;
void main(){vec2 v=texture(air,uv).xy-.5*vec2(texture(press,uv+vec2(texel.x,0.)).x-texture(press,uv-vec2(texel.x,0.)).x,texture(press,uv+vec2(0.,texel.y)).x-texture(press,uv-vec2(0.,texel.y)).x);
  o=vec4(v,0.,1.);}`;

/** Where the wood gives off flame now: behind the wood (r) or before it (g). */
export const SOURCES =
    HEAD +
    `
uniform vec4 Q[${MAX_SOURCES}];uniform vec2 W[${MAX_SOURCES}];uniform int count;uniform vec2 dom;out vec4 o;
void main(){vec2 p=uv*dom;float a=1.,b=1.;
  for(int i=0;i<count;i++){vec2 d=(p-Q[i].xy)/vec2(Q[i].z,Q[i].z*W[i].y);float g=Q[i].w*exp(-dot(d,d));if(W[i].x>.5)b*=1.-g;else a*=1.-g;}
  o=vec4(1.-a,1.-b,0.,1.);}`;

/** The flames carried by the air, burning out as they rise: what is left to
 *  burn behind the wood (r) and before it (g), and the hot air over them (b). */
export const CARRY =
    HEAD +
    NOISE +
    `
uniform sampler2D air,smoke,src;uniform vec2 dom;uniform float dt,life,t,tall,foot;uniform vec2 up;out vec4 o;
void main(){
  vec2 v=texture(air,uv).xy;vec4 s=texture(smoke,uv-dt*v/dom);
  vec2 p=uv*dom;float n=noise(vec3(p*vec2(5.2,3.)-up*t*2.6,t*1.1));
  float m=noise(vec3(p*vec2(15.,8.)-up*t*5.,t*2.+7.));
  s.rg-=dt/life*(.3+1.25*n*n+.6*m*m)*(1.25-.35*s.rg)*(1.+2.2*smoothstep(.5,1.5,(p.y-foot)/tall));
  s.b*=exp(-dt*2.2);
  vec4 q=texture(src,uv);float k=.3+.62*noise(vec3(p*vec2(19.,5.)-up*t*2.,t*1.9+20.))+.42*noise(vec3(p*vec2(6.,3.),t*2.6+50.));
  s.rg=max(s.rg,min(vec2(1.),q.rg*k));s.b=max(s.b,.8*max(s.r,s.g));
  o=vec4(max(s.rgb,0.),1.);}`;

const FLAME = `
// The flame's light for how much is left to burn: one warm hue that a
// brighter flame overexposes, from orange through yellow to nearly white.
vec3 flame(float y){float a=smoothstep(.015,.2,y);float i=a*(.13+.5*y+4.6*y*y*y);return i*vec3(1.7,.6,.14);}
`;

/** The flames small, for their light on everything else. */
export const GLOW =
    HEAD +
    FLAME +
    `
uniform sampler2D smoke;out vec4 o;void main(){vec4 s=texture(smoke,uv);o=vec4(1.-exp(-(flame(s.r)+flame(s.g))*.7),1.);}`;

/** The wood, coals and ground as the flames light them now, and where the wood
 *  itself is and how far off, for FIRE. */
export const LIT =
    HEAD +
    NOISE +
    CAMERA +
    `
uniform sampler2D glow,a0,a1,a2,b0,b1,b2;
uniform float fade;      // from the wood that was (b) to the wood that is (a)
uniform float woodTop;   // the share of the canvas the wood's textures cover
uniform float t,heat,coals,burnt,tall,ember;
layout(location=0) out vec4 o;
layout(location=1) out vec4 edge;

vec3 lights(vec3 p,vec3 n,float sh){
  vec3 c=vec3(0.);
  for(int k=0;k<4;k++){
    float f=float(k);vec3 at=vec3((f==0.?-.34:f==1.?.3:f==2.?-.06:.08)*(.4+tall*.35),.22+tall*(f<2.?.16:f<3.?.42:.75),f==0.?.3:f==1.?.12:f==2.?.42:-.25);
    vec3 q=at;float d=FAR-dot(q,BACK);vec2 u=(vec2(q.x,dot(q,UP))*FAR/d+view.zw)/view.xy;
    float e=dot(textureLod(glow,u,4.6).rgb,vec3(.45,.55,0.));
    vec3 l=at-p;float r2=dot(l,l);l/=sqrt(r2);
    float w=max(0.,(dot(n,l)+.18)/1.18);
    c+=vec3(1.,.5,.17)*e*w*(f<2.?mix(1.,sh,.55):mix(1.,sh,.85))*5.4/(.3+r2);
  }
  return c;}

vec4 wood(sampler2D g0,sampler2D g1,sampler2D g2,vec2 u,vec3 ro,vec3 rd){
  vec4 a=texture(g0,u),b=texture(g1,u),c=texture(g2,u);
  if(b.a<=0.)return vec4(0.);
  bool isWood=b.a>.75;float solid=isWood?1.:b.a*2.;
  vec3 p=ro+rd*a.w,n=normalize(a.xyz);float where=c.r*4.;
  vec3 col=b.rgb;float char=0.;
  if(isWood){
    float w=where+.75*(fbm(p*4.3)-.5)-burnt*1.15;
    char=1.-smoothstep(.75,1.2,w);
    // Browned, then black, and ash on what has burnt longest.
    col=mix(col,col*vec3(.42,.3,.24),1.-smoothstep(1.1,2.1,w));
    vec3 ash=vec3(.36,.335,.31)*(.55+.7*noise(p*31.));
    vec3 black=mix(vec3(.026,.022,.02),ash,smoothstep(.45,.95,n.y)*smoothstep(.42,.7,fbm(p*7.+3.))*(.35+.5*burnt));
    col=mix(col,black,char);
  }
  vec3 lit=lights(p,n,c.a);
  // The coals' red light from underneath.
  vec3 k=vec3(0.,.03,.05)-p;float r2=dot(k,k);k/=sqrt(r2);
  lit+=vec3(1.,.27,.06)*coals*.5*max(0.,(dot(n,k)+.35)/1.35)/(.12+r2);
  float open=c.b;
  vec3 res=col*(lit*open+(vec3(.05,.042,.04)*(.6+.4*n.y)+vec3(.085,.036,.012)*heat*(.35+.65*max(0.,n.z))/(1.+where*.35))*(.35+.65*open));
  // The cracks and coals glow, breathing slowly.
  float br=smoothstep(.36,.72,fbm(vec3(p.xz*2.9+3.,p.y*2.6+t*.07)));float br2=noise(vec3(p*7.+t*.22));
  // Hottest underneath, by the coals.
  float low=1.-smoothstep(.05,.75,p.y);
  float hot=isWood?char*(1.-smoothstep(.3,1.05,where-burnt*.25))*(.22+.78*low):1.-smoothstep(.35,1.05,where);
  float g=c.g*hot*(isWood?br*(.25+1.1*br2):(.42+.7*br)*(.5+.8*br2));
  float body=hot*(isWood?.14*low*br:.16+.5*br)*clamp(br2*1.7-.3,0.,1.);
  float e=(g*1.9+body)*ember;
  res+=e*vec3(1.35,.27,.03)*(.55+.75*e);
  res=1.-exp(-res*1.55);
  // The ground is the page's own night, but for what the fire lights.
  if(!isWood){float near=1.-smoothstep(.9,1.5,where);float l=max(res.r,max(res.g,res.b));return vec4(res,max(near,clamp(l*2.2,0.,.8)))*solid;}
  return vec4(res,1.);}

void main(){
  vec3 ro,rd;ray(vec2(uv.x,uv.y*woodTop),ro,rd);
  o=wood(a0,a1,a2,uv,ro,rd);
  if(fade<1.)o=mix(wood(b0,b1,b2,uv,ro,rd),o,fade);
  float ma=step(.75,texture(a1,uv).a),mb=step(.75,texture(b1,uv).a);
  edge=vec4(mix(mb,ma,fade),clamp((texture(a0,uv).w-FAR+3.)/6.,0.,1.),0.,1.);}`;

export const FIRE =
    HEAD +
    NOISE +
    FLAME +
    `
uniform sampler2D smoke,glow,lit,edge;uniform vec2 dom,px;uniform float t,woodTop;out vec4 o;
vec2 around(int i){return i<4?vec2(i<2?1.:-1.,i%2==0?1.:-1.)*.75:vec2(i<6?float(i*2-9):0.,i<6?0.:float(i*2-13));}
void main(){
  vec4 c=vec4(0.);float cover=0.;
  if(uv.y<woodTop){
    vec2 u=vec2(uv.x,uv.y/woodTop);
    c=texture(lit,u);vec2 m=texture(edge,u).rg;cover=m.r;
    // Smooth where one piece ends and another begins.
    float cs=cover,off=0.;
    for(int i=0;i<8;i++){vec2 e=texture(edge,u+around(i)*px).rg;off=max(off,max(abs(e.r-m.r),step(.012,abs(e.g-m.g))));cs+=e.r;}
    if(off>.4){vec4 sum=c;for(int i=0;i<8;i++)sum+=texture(lit,u+around(i)*px);c=sum/9.;cover=cs/9.;}
  }
  // The flames: bent a little by the heat, so they are finer than the air's grid.
  // Most of the canvas is night: nothing to bend where there is no flame near.
  vec4 s=vec4(0.);
  if(textureLod(glow,uv,2.).r>0.){vec3 at=vec3(uv*dom*vec2(9.,6.)-vec2(0.,t*3.4),t*1.4);
    s=texture(smoke,uv+(vec2(noise(at),noise(at+30.))-.5)*.014);}
  // Before the wood only the flames' hearts show, so it isn't seen through a haze.
  s.g=mix(s.g,max(0.,s.g*1.22-.22),cover);
  vec3 e=flame(s.r)*(1.-.97*cover)+flame(s.g);
  // The glow round them, and the light in the air.
  vec2 m=min(uv,1.-uv);float rim=smoothstep(0.,.2,m.x)*smoothstep(0.,.2,m.y);
  vec3 halo=(textureLod(glow,uv,2.5).rgb*.1+textureLod(glow,uv,4.).rgb*.13+textureLod(glow,uv,5.2).rgb*.17)*rim;
  vec3 f=1.-exp(-(e+halo*vec3(1.,.8,.62)));
  // The flames hide a little of what is behind them.
  float thick=.45*smoothstep(.12,.7,max(s.r*(1.-cover),s.g));
  vec3 rgb=1.-(1.-c.rgb*(1.-thick))*(1.-f);
  // A grain finer than a step of colour, or the dim light shows its bands.
  rgb+=(hash(vec3(gl_FragCoord.xy,fract(t)*61.))-.5)/255.*step(.002,rgb.r);
  rgb=max(rgb,0.);
  // Never brighter than it is solid: WebKit cuts such pixels off.
  o=vec4(rgb,max(c.a*(1.-thick)+thick,max(rgb.r,max(rgb.g,rgb.b))));}`;
