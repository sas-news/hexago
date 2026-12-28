/*
 * HEXAGO ニューラル探索コア（ルール・特徴量・推論・PUCT 探索）。
 * 同じソースを wasm32（配信用, build.sh）と x86（自己対戦用, selfplay.c / 学習用, features.so）でビルドする。
 * libc に依存しない。盤面の色は 1..pc、0 は空点。点の並びは js/core/geometry.js の build() と同一。
 */
typedef signed char i8; typedef unsigned char u8; typedef short i16; typedef int i32;
typedef unsigned int u32; typedef unsigned long long u64;

#define MAXN 469
#define MAXP 6
#define NF 23            /* 入力特徴の枚数 */
#ifndef CH
#define CH 32            /* チャネル数 */
#endif
#ifndef BLK
#define BLK 5            /* 残差ブロック数 */
#endif
#define VH 48            /* 価値ヘッドの隠れ層 */
#define OWN 7            /* 所有者クラス: 相対席 0..5 と中立 */
#define KEEP 56          /* 根以外で保持する候補手の数（事前確率の上位） */
#ifndef MAXNODES
#define MAXNODES 60000
#endif
#define MAXEDGES (MAXNODES*24)
#define MAXHIST 2048
#define MAXDEPTH 512

#ifdef __wasm__
#define EXPORT __attribute__((visibility("default")))
void *memset(void *d,int c,unsigned long n){u8*p=d;while(n--)*p++=(u8)c;return d;}
void *memcpy(void *d,const void *s,unsigned long n){u8*p=d;const u8*q=s;while(n--)*p++=*q++;return d;}
#define VL 4
#define PTS 1
#else
#include <string.h>
#define EXPORT
#define VL 16
#define PTS 4
#endif
typedef float vf __attribute__((vector_size(VL*4)));
typedef float vfu __attribute__((vector_size(VL*4),aligned(4)));
#define ALN __attribute__((aligned(64)))
#define NV (CH/VL)

/* ---------- 盤 ---------- */
static i32 N, SIDE_;
static i16 nb[MAXN][6];      /* 方向つき近傍（無ければ -1） */
static i16 nl[MAXN][6]; static u8 nd[MAXN];
static i16 sym[12][MAXN];    /* 六角盤の対称変換 */
static const int DQ[6]={1,0,-1,-1,0,1}, DR[6]={0,1,1,0,-1,-1};

EXPORT i32 hx_init(i32 size){
  if (N && SIDE_==(size+1)/2) return N;
  int side=(size+1)/2, R=side-1; static i16 map[27][27]; int c=0;
  for(int r=0;r<27;r++)for(int q=0;q<27;q++)map[r][q]=-1;
  for(int r=-R;r<=R;r++)for(int q=-R;q<=R;q++){int s=q+r;if(s<0)s=-s;if(s<=R)map[r+13][q+13]=(i16)c++;}
  for(int r=-R;r<=R;r++)for(int q=-R;q<=R;q++){int i=map[r+13][q+13];if(i<0)continue;nd[i]=0;
    for(int d=0;d<6;d++){int a=q+DQ[d]+13,b=r+DR[d]+13;int j=(a<0||b<0||a>26||b>26)?-1:map[b][a];
      nb[i][d]=(i16)j; if(j>=0)nl[i][nd[i]++]=(i16)j;}}
  for(int m=0;m<12;m++)for(int r=-R;r<=R;r++)for(int q=-R;q<=R;q++){int i=map[r+13][q+13];if(i<0)continue;
    int a=q,b=r,t;if(m>=6){t=a;a=b;b=t;}for(int k=0;k<m%6;k++){t=a+b;a=-b;b=t;}sym[m][i]=map[b+13][a+13];}
  SIDE_=side; N=c; return c;
}

static u32 rs=0x9E3779B9u;
static u32 rnd(void){rs^=rs<<13;rs^=rs>>17;rs^=rs<<5;return rs;}
static float rndf(void){return (rnd()>>8)*(1.0f/16777216.0f);}

/* js/core/state.js hash()（cyrb53）と同値 */
static u64 hashb(const i8*b){
  u32 h1=0xdeadbeefu,h2=0x41c6ce57u;
  for(int i=0;i<N;i++){h1=(h1^(u32)b[i])*2654435761u;h2=(h2^(u32)b[i])*1597334677u;}
  h1=((h1^(h1>>16))*2246822507u)^((h2^(h2>>13))*3266489909u);
  h2=((h2^(h2>>16))*2246822507u)^((h1^(h1>>13))*3266489909u);
  return 4294967296ull*(u64)(2097151u&h2)+(u64)h1;
}

/* 連を走査し石を st[] に入れる。lim 個の呼吸点で打ち切る（0=打ち切らない）。返り値は呼吸点数 */
static i32 mk[MAXN], mkid; static i16 st[MAXN]; static int stn;
static int scan(const i8*b,int s,int lim){
  int c=b[s],l=0; int id=++mkid; stn=0; st[stn++]=(i16)s; mk[s]=id;
  for(int k=0;k<stn;k++){int x=st[k];for(int j=0;j<nd[x];j++){int t=nl[x][j];if(mk[t]==id)continue;
    if(b[t]==0){mk[t]=id;if(++l==lim)return l;}else if(b[t]==c){mk[t]=id;st[stn++]=(i16)t;}}}
  return l;
}
/* 着手。返り値 -1=自殺手（盤は元のまま）, それ以外=取った石数 */
static int put(i8*b,int i,int p){
  int cap=0; b[i]=(i8)p;
  for(int j=0;j<nd[i];j++){int t=nl[i][j];if(b[t]&&b[t]!=p&&!scan(b,t,1)){cap+=stn;for(int k=0;k<stn;k++)b[st[k]]=0;}}
  if(!cap&&!scan(b,i,1)){b[i]=0;return -1;}
  return cap;
}

/* ---------- 終局採点: rules.js detectDeadStonesSmart + territory の移植 ---------- */
static i16 regid[MAXN]; static u8 regmask[MAXN+1]; static i16 regsz[MAXN+1];
static void regions(const i8*b){
  int c=0; static i16 q[MAXN]; for(int i=0;i<N;i++)regid[i]=-1;
  for(int i=0;i<N;i++)if(!b[i]&&regid[i]<0){int n=0,m=0;q[n++]=(i16)i;regid[i]=(i16)c;
    for(int k=0;k<n;k++)for(int j=0;j<nd[q[k]];j++){int t=nl[q[k]][j];if(b[t])m|=1<<b[t];else if(regid[t]<0){regid[t]=(i16)c;q[n++]=(i16)t;}}
    regmask[c]=(u8)m;regsz[c]=(i16)n;c++;}
}
static int capturable(const i8*b0,const i16*g,int gn,int color,int pc){
  static i8 b[MAXN]; memcpy(b,b0,N); static i16 lib[MAXN]; static i32 lm[MAXN],lid;
  for(int step=0;step<64;step++){
    int ln=0,moved=0; lid++;
    for(int k=0;k<gn;k++)for(int j=0;j<nd[g[k]];j++){int t=nl[g[k]][j];if(!b[t]&&lm[t]!=lid){lm[t]=lid;lib[ln++]=(i16)t;}}
    if(!ln)return 1;
    for(int a=0;a<ln&&!moved;a++){int l=lib[a],cs[MAXP],cn=0,used=0;
      for(int j=0;j<nd[l];j++){int c=b[nl[l][j]];if(c&&c!=color&&!(used>>c&1)){used|=1<<c;cs[cn++]=c;}}
      for(int c=1;c<=pc;c++)if(c!=color&&!(used>>c&1))cs[cn++]=c;
      for(int x=0;x<cn;x++){if(put(b,l,cs[x])<0)continue;if(!b[g[0]])return 1;moved=1;break;}}
    if(!moved)return 0;
  }
  return 0;
}
/* own[i]: 最終的な持ち主(0=中立)。sc[1..pc]: 得点 */
static void finalscore(const i8*b0,int pc,i8*own,i16*sc){
  static i8 b[MAXN]; static u8 seen[MAXN]; static i16 g[MAXN],stk[MAXN*6]; static i32 gm[MAXN],gid;
  memcpy(b,b0,N); memset(seen,0,sizeof seen); regions(b0);
  for(int i=0;i<N;i++){int c=b0[i];if(!c||seen[i])continue;
    int gn=0,sn=0;gid++;g[gn++]=(i16)i;gm[i]=gid;stk[sn++]=(i16)i;
    while(sn){int x=stk[--sn];for(int j=0;j<nd[x];j++){int t=nl[x][j];if(b0[t]==c&&gm[t]!=gid){gm[t]=gid;g[gn++]=(i16)t;stk[sn++]=(i16)t;}}}
    int eyes=0,libs=0,enc=1;static i32 em[MAXN],eid;eid++;
    for(int k=0;k<gn;k++){seen[g[k]]=1;for(int j=0;j<nd[g[k]];j++){int t=nl[g[k]][j];if(b0[t]||em[t]==eid)continue;em[t]=eid;libs++;
      int all=nd[t]>=3;for(int z=0;z<nd[t]&&all;z++)if(b0[nl[t][z]]!=c)all=0;eyes+=all;
      int r=regid[t];int lim=gn*2+2;if(lim<6)lim=6;if(!(regmask[r]&~(1<<c))||regsz[r]>lim)enc=0;}}
    if(!libs||eyes>=2||!enc)continue;
    if(capturable(b0,g,gn,c,pc))for(int k=0;k<gn;k++)b[g[k]]=0;}
  regions(b);for(int p=0;p<=MAXP;p++)sc[p]=0;
  for(int i=0;i<N;i++){int o=b[i];if(!o){int m=regmask[regid[i]];if(m&&!(m&(m-1))){o=0;while(m>1){m>>=1;o++;}}}
    own[i]=(i8)o;if(o)sc[o]++;}
}

/* ---------- 連・合法手・「打つ意味のない点」 ---------- */
static i16 chid[MAXN], chlib[MAXN], chsz[MAXN]; static int chn;
static void chains(const i8*b){
  chn=0;for(int i=0;i<N;i++)chid[i]=-1;
  for(int i=0;i<N;i++)if(b[i]&&chid[i]<0){int l=scan(b,i,0);for(int k=0;k<stn;k++)chid[st[k]]=(i16)chn;chlib[chn]=(i16)l;chsz[chn]=(i16)stn;chn++;}
}
static int legal_nc(const i8*b,int i,int p){ /* chains() 済み。コウは別途 */
  if(b[i])return 0;
  for(int j=0;j<nd[i];j++){int t=nl[i][j];if(!b[t])return 1;if(b[t]==p){if(chlib[chid[t]]>=2)return 1;}else if(chlib[chid[t]]==1)return 1;}
  return 0;
}
/* 自分の無条件生き(Benson)の純粋な地と一点眼を埋める手は常に損得ゼロ以下なので候補から外す */
static u8 useless[MAXN];
static void find_useless(const i8*b,int p){
  static i16 rl[MAXN][8]; static u8 rln[MAXN],ralive[MAXN],calive[MAXN],pure[MAXN];
  static i16 rid[MAXN],q[MAXN]; int rn=0;
  for(int i=0;i<N;i++){useless[i]=0;rid[i]=-1;}
  for(int i=0;i<N;i++){if(b[i]==p||rid[i]>=0)continue;
    int n=0;q[n++]=(i16)i;rid[i]=(i16)rn;int pu=1;
    for(int k=0;k<n;k++){int x=q[k];if(b[x])pu=0;for(int j=0;j<nd[x];j++){int t=nl[x][j];if(b[t]!=p&&rid[t]<0){rid[t]=(i16)rn;q[n++]=(i16)t;}}}
    /* 領域内のすべての空点に接する自分の連だけが「急所つき」 */
    int first=1,ln=0;
    for(int k=0;k<n;k++){int x=q[k];if(b[x])continue;i16 a[6];int an=0;
      for(int j=0;j<nd[x];j++){int t=nl[x][j];if(b[t]==p){int c=chid[t],d=0;for(int z=0;z<an;z++)if(a[z]==c)d=1;if(!d)a[an++]=(i16)c;}}
      if(first){for(int z=0;z<an;z++)rl[rn][z]=a[z];ln=an;first=0;}
      else{int m=0;for(int z=0;z<ln;z++)for(int y=0;y<an;y++)if(rl[rn][z]==a[y]){rl[rn][m++]=rl[rn][z];break;}ln=m;}
      if(!ln)break;}
    rln[rn]=(u8)ln;ralive[rn]=1;pure[rn]=(u8)pu;rn++;}
  for(int c=0;c<chn;c++)calive[c]=1;
  for(int ch=1;ch;){ch=0;static i16 cnt[MAXN];for(int c=0;c<chn;c++)cnt[c]=0;
    for(int r=0;r<rn;r++)if(ralive[r])for(int z=0;z<rln[r];z++)cnt[rl[r][z]]++;
    for(int i=0;i<N;i++)if(b[i]==p&&calive[chid[i]]&&cnt[chid[i]]<2){calive[chid[i]]=0;ch=1;}
    if(ch)for(int i=0;i<N;i++)if(rid[i]>=0&&ralive[rid[i]])for(int j=0;j<nd[i];j++){int t=nl[i][j];if(b[t]==p&&!calive[chid[t]]){ralive[rid[i]]=0;break;}}}
  int any=0;for(int c=0;c<N;c++)if(b[c]==p&&calive[chid[c]]){any=1;break;}
  for(int i=0;i<N;i++){if(b[i])continue;int o=0;for(int j=0;j<nd[i];j++)o+=b[nl[i][j]]==p;
    if(o==nd[i])useless[i]=1; else if(any&&ralive[rid[i]]&&pure[rid[i]]&&rln[rid[i]])useless[i]=1;}
}

/* ---------- 特徴量 ---------- */
typedef struct {i8 b[MAXN]; i32 pc,turn,passes,out,last1,last2;} Pos;
static int nactive(const Pos*s){int c=0;for(int p=1;p<=s->pc;p++)c+=!(s->out>>p&1);return c;}
static int nextp(const Pos*s,int p){do p=p%s->pc+1;while(s->out>>p&1);return p;}
/* f[i*NF+k]。chains() を内部で呼ぶ */
static void feats(const Pos*s,float*f){
  int pc=s->pc,t=s->turn; float seat[5]={0};
  for(int k=1;k<pc;k++)if(!(s->out>>((t-1+k)%pc+1)&1))seat[k-1]=1;
  float ps=(float)s->passes/(float)nactive(s),sz=N/469.0f; chains(s->b);
  for(int i=0;i<N;i++){float*x=f+i*NF;for(int k=0;k<NF;k++)x[k]=0;
    x[0]=1;int c=s->b[i];
    if(!c){x[1]=1;x[13]=!legal_nc(s->b,i,t);}
    else{int r=(c-t+pc)%pc;x[2+r]=1;int l=chlib[chid[i]];if(l<=3&&l>0)x[7+l]=1;if(s->out>>c&1)x[14]=1;}
    if(i==s->last1)x[11]=1;if(i==s->last2)x[12]=1;
    for(int k=0;k<5;k++)x[15+k]=seat[k];x[20]=ps;x[21]=sz;x[22]=nd[i]<6;}
}

/* ---------- 推論 ---------- */
/* 重みの並び: conv0, {conv1,conv2}×BLK（各 [7][cin][CH]+bias[CH]）, pool{[2CH][CH]}×2, ヘッド */
#define PCONV(ci) (7*(ci)*CH+CH)
#define NW (PCONV(NF)+2*BLK*PCONV(CH)+2*2*CH*CH+(CH+1)+(CH*OWN+OWN)+(2*CH*VH+VH)+(VH*7+7))
static float W[NW] ALN;
EXPORT float* hx_weights(void){return W;}
EXPORT i32 hx_nw(void){return NW;}
static float A[MAXN+PTS+1][CH] ALN, B[MAXN+PTS+1][CH] ALN, X[MAXN+PTS+1][CH] ALN, IN[MAXN+PTS+1][NF];

static const float* conv(const float*restrict w,const float*in,int ci,float (*restrict out)[CH]){
  const float*bias=w+7*ci*CH;
  for(int i=0;i<N;i+=PTS){
    vf a[PTS][NV];
    for(int p=0;p<PTS;p++)for(int v=0;v<NV;v++)a[p][v]=*(const vfu*)(bias+v*VL);
    for(int k=0;k<7;k++){
      const float*x[PTS];int any=0;
      for(int p=0;p<PTS;p++){int j=i+p<N?(k?nb[i+p][k-1]:i+p):-1;if(j<0)j=N;else any=1;x[p]=in+j*ci;}
      if(!any)continue;
      const float*wk=w+k*ci*CH;
      for(int c=0;c<ci;c++,wk+=CH){
#if PTS==1
        float z=x[0][c];if(z==0)continue;
        for(int v=0;v<NV;v++)a[0][v]+=z**(const vfu*)(wk+v*VL);
#else
        for(int p=0;p<PTS;p++)for(int v=0;v<NV;v++)a[p][v]+=x[p][c]**(const vfu*)(wk+v*VL);
#endif
      }
    }
    for(int p=0;p<PTS;p++)for(int v=0;v<NV;v++)*(vf*)(out[i+p]+v*VL)=a[p][v];
  }
  return w+7*ci*CH+CH;
}
static void relu(float (*x)[CH]){for(int i=0;i<N;i++)for(int c=0;c<CH;c++)x[i][c]=x[i][c]>0?x[i][c]:0;}
static void pool(float (*x)[CH],float*g){
  for(int c=0;c<CH;c++){g[c]=0;g[CH+c]=x[0][c];}
  for(int i=0;i<N;i++)for(int c=0;c<CH;c++){float v=x[i][c];g[c]+=v;if(v>g[CH+c])g[CH+c]=v;}
  for(int c=0;c<CH;c++)g[c]/=N;
}
static float o_pol[MAXN+1], o_own[MAXN][OWN], o_win[MAXP];
/* IN に特徴量を入れて呼ぶ */
static void forward(void){
  const float*w=W; float g[2*CH],h[VH];
  for(int k=0;k<NF;k++)IN[N][k]=0; for(int c=0;c<CH;c++)A[N][c]=B[N][c]=0;
  w=conv(w,&IN[0][0],NF,X);
  const float*pw=W+PCONV(NF)+2*BLK*PCONV(CH);
  for(int b=0;b<BLK;b++){
    for(int i=0;i<N;i++)for(int c=0;c<CH;c++)A[i][c]=X[i][c]>0?X[i][c]:0;
    for(int c=0;c<CH;c++)A[N][c]=0;
    w=conv(w,&A[0][0],CH,B);
    if(b==1||b==3){float q[CH];pool(A,g);for(int c=0;c<CH;c++)q[c]=0;
      for(int z=0;z<2*CH;z++)for(int c=0;c<CH;c++)q[c]+=g[z]*pw[z*CH+c];
      pw+=2*CH*CH;for(int i=0;i<N;i++)for(int c=0;c<CH;c++)B[i][c]+=q[c];}
    relu(B);for(int c=0;c<CH;c++)B[N][c]=0;
    w=conv(w,&B[0][0],CH,A);
    for(int i=0;i<N;i++)for(int c=0;c<CH;c++)X[i][c]+=A[i][c];
  }
  relu(X); w=pw;
  for(int i=0;i<N;i++){float s=w[CH];for(int c=0;c<CH;c++)s+=w[c]*X[i][c];o_pol[i]=s;} w+=CH+1;
  for(int i=0;i<N;i++){for(int o=0;o<OWN;o++)o_own[i][o]=w[CH*OWN+o];
    for(int c=0;c<CH;c++){float v=X[i][c];if(v!=0)for(int o=0;o<OWN;o++)o_own[i][o]+=v*w[c*OWN+o];}} w+=CH*OWN+OWN;
  pool(X,g);for(int k=0;k<VH;k++)h[k]=w[2*CH*VH+k];
  for(int z=0;z<2*CH;z++)for(int k=0;k<VH;k++)h[k]+=g[z]*w[z*VH+k]; w+=2*CH*VH+VH;
  float o[7];for(int k=0;k<7;k++)o[k]=w[VH*7+k];
  for(int z=0;z<VH;z++)if(h[z]>0)for(int k=0;k<7;k++)o[k]+=h[z]*w[z*7+k];
  for(int k=0;k<MAXP;k++)o_win[k]=o[k]; o_pol[N]=o[6];
}
static float xexp(float x){
  if(x<-60)return 0; if(x>60)x=60;
  float t=x*1.44269504f; int i=(int)(t<0?t-1:t); float f=(t-i)*0.69314718f;
  float r=1+f*(1+f*(0.5f+f*(0.16666667f+f*(0.041666667f+f*(0.0083333f+f*0.0013889f)))));
  union{i32 i;float f;}u; u.i=(i+127)<<23; return r*u.f;
}

/* ---------- 評価値 ---------- */
static float S_W=0.4f;      /* 勝率と得点差の配合 */
static float scoreu(float m){float x=m/(0.10f*N);float a=x<0?-x:x;return 0.5f+0.5f*x/(1+a);}
static void utility(const Pos*s,const float*win,const float*sc,float*u){ /* 添字は絶対席 1..pc */
  for(int p=1;p<=s->pc;p++){u[p]=0;if(s->out>>p&1)continue;float bo=-1e9f;
    for(int q=1;q<=s->pc;q++)if(q!=p&&!(s->out>>q&1)&&sc[q]>bo)bo=sc[q];
    u[p]=(1-S_W)*win[p]+S_W*scoreu(sc[p]-bo);}
}
static void termval(const Pos*s,float*u){
  static i8 own[MAXN];i16 sc[MAXP+1];finalscore(s->b,s->pc,own,sc);
  float win[MAXP+1]={0},fs[MAXP+1];int best=-1,k=0;
  for(int p=1;p<=s->pc;p++){fs[p]=sc[p];if(!(s->out>>p&1)&&sc[p]>best)best=sc[p];}
  for(int p=1;p<=s->pc;p++)if(!(s->out>>p&1)&&sc[p]==best)k++;
  for(int p=1;p<=s->pc;p++)if(!(s->out>>p&1)&&sc[p]==best)win[p]=1.0f/k;
  utility(s,win,fs,u);
}
static void netval(const Pos*s,float*u,float*winout,float*scout){
  float win[MAXP+1]={0},sc[MAXP+1]={0},t=0,mx=-1e9f;int pc=s->pc;
  for(int k=0;k<pc;k++){int p=(s->turn-1+k)%pc+1;if(!(s->out>>p&1)&&o_win[k]>mx)mx=o_win[k];}
  for(int k=0;k<pc;k++){int p=(s->turn-1+k)%pc+1;if(!(s->out>>p&1)){win[p]=xexp(o_win[k]-mx);t+=win[p];}}
  for(int p=1;p<=pc;p++)win[p]/=t;
  for(int i=0;i<N;i++){float e[OWN],m=o_own[i][6],z=0;for(int k=0;k<pc;k++)if(o_own[i][k]>m)m=o_own[i][k];
    for(int k=0;k<pc;k++){e[k]=xexp(o_own[i][k]-m);z+=e[k];}z+=xexp(o_own[i][6]-m);
    for(int k=0;k<pc;k++)sc[(s->turn-1+k)%pc+1]+=e[k]/z;}
  utility(s,win,sc,u);
  if(winout)for(int p=1;p<=pc;p++)winout[p]=win[p];
  if(scout)for(int p=1;p<=pc;p++)scout[p]=sc[p];
}

/* ---------- 探索木 ---------- */
typedef struct {i32 child,n; float w,p; i16 mv; u8 dead;} Edge;
typedef struct {i32 e0; i16 ne; i8 mover; u8 term,pf; i32 n; float q0; float u[MAXP+1];} Node;
typedef struct {Node nd[MAXNODES]; Edge ed[MAXEDGES]; i32 nn,ne;} Tree;
static Tree T0,T1,*T=&T0; static i32 root=-1; static Pos R;
static u64 hist[MAXHIST]; static i32 histn;
static u8 rootbad[MAXN];     /* 根で禁止する点（JS 側の判定） */
static float C_PUCT=0.9f, FPU=0.10f, C_ROOT=1.0f;
static float root_win[MAXP+1],root_sc[MAXP+1];
static i32 forcepass, nopass; /* nopass: 学習初期に、打てる点がある間はパスを候補から外す */

static int seen_hash(u64 h){for(int i=histn-1;i>=0;i--)if(hist[i]==h)return 1;return 0;}
/* 着手して手番を進める。返り値 0=反則 */
static u64 pathh[MAXDEPTH]; static int pathn;
static int play(Pos*s,int mv){
  if(mv<0){s->passes++;s->last2=s->last1;s->last1=-1;if(s->passes<nactive(s))s->turn=nextp(s,s->turn);return 1;}
  static i8 sv[MAXN];memcpy(sv,s->b,N);
  int c=put(s->b,mv,s->turn);if(c<0)return 0;
  if(c||pathn<MAXDEPTH){u64 h=hashb(s->b);
    if(c){int d=seen_hash(h);for(int k=0;k<pathn&&!d;k++)d=pathh[k]==h;if(d){memcpy(s->b,sv,N);return 0;}}
    if(pathn<MAXDEPTH)pathh[pathn++]=h;}
  s->passes=0;s->last2=s->last1;s->last1=mv;s->turn=nextp(s,s->turn);return 1;
}
static int newnode(void){if(T->nn>=MAXNODES)return -1;Node*z=&T->nd[T->nn];z->e0=-1;z->ne=0;z->term=0;z->n=0;z->q0=0;return T->nn++;}

static int superko(const Pos*s,int mv){ /* 根用: 取る手だけ過去局面と照合（ページの sim() と同じ） */
  static i8 b[MAXN];int a=0;for(int j=0;j<nd[mv];j++){int t=nl[mv][j];if(s->b[t]&&s->b[t]!=s->turn&&chlib[chid[t]]==1)a=1;}
  if(!a)return 0;memcpy(b,s->b,N);put(b,mv,s->turn);return seen_hash(hashb(b));
}
static int expand(int id,const Pos*s,int isroot){ /* 評価して候補手を作る */
  Node*z=&T->nd[id];z->mover=(i8)s->turn;z->pf=s->passes>0;
  if(s->passes>=nactive(s)){z->term=1;termval(s,z->u);z->q0=z->u[s->turn];return 1;}
  static float fb[MAXN][NF],tp[MAXN],to[MAXN][OWN]; feats(s,&fb[0][0]);
  /* 局面ごとに乱数で選んだ対称形で評価する（並列 Worker の読みが同一にならない） */
  const i16*y=sym[rnd()%12]; for(int i=0;i<N;i++)for(int k=0;k<NF;k++)IN[y[i]][k]=fb[i][k];
  forward();
  for(int i=0;i<N;i++){tp[i]=o_pol[y[i]];for(int k=0;k<OWN;k++)to[i][k]=o_own[y[i]][k];}
  for(int i=0;i<N;i++){o_pol[i]=tp[i];for(int k=0;k<OWN;k++)o_own[i][k]=to[i][k];}
  netval(s,z->u,isroot?root_win:0,isroot?root_sc:0);z->q0=z->u[s->turn];
  find_useless(s->b,s->turn);
  static float pr[MAXN+1];static i16 mv[MAXN+1];int m=0;float mx=o_pol[N];
  for(int i=0;i<N;i++){if(useless[i]||!legal_nc(s->b,i,s->turn))continue;if(isroot&&(rootbad[i]||superko(s,i)))continue;mv[m]=(i16)i;pr[m]=o_pol[i];if(pr[m]>mx)mx=pr[m];m++;}
  if(!nopass||!m){mv[m]=-1;pr[m]=o_pol[N];m++;}
  mx=pr[0];for(int k=1;k<m;k++)if(pr[k]>mx)mx=pr[k];
  float t=0;for(int k=0;k<m;k++){pr[k]=xexp(pr[k]-mx);t+=pr[k];}
  for(int k=0;k<m;k++)pr[k]/=t;
  int keep=isroot?m:(m<KEEP?m:KEEP);
  if(keep<m){ /* 上位 keep 個を前へ（部分選択） */
    float lo=0,hi=1;for(int it=0;it<18;it++){float mid=(lo+hi)*0.5f;int c=0;for(int k=0;k<m;k++)c+=pr[k]>mid;if(c>keep)lo=mid;else hi=mid;}
    int k2=0;for(int k=0;k<m;k++)if(pr[k]>hi||mv[k]<0){pr[k2]=pr[k];mv[k2++]=mv[k];}
    m=k2;}
  if(T->ne+m>MAXEDGES)return 0;
  z->e0=T->ne;z->ne=(i16)m;
  for(int k=0;k<m;k++){Edge*e=&T->ed[T->ne++];e->child=-1;e->n=0;e->w=0;e->p=pr[k];e->mv=mv[k];e->dead=0;}
  return 1;
}
static int sel(const Node*z,int isroot){
  Edge*e=T->ed+z->e0;int b=-1;float bv=-1e9f,vis=0,wq=0;int tot=0;
  for(int k=0;k<z->ne;k++)if(e[k].n){vis+=e[k].p;wq+=e[k].w;tot+=e[k].n;}
  float q=(z->q0+wq)/(1+tot);
  float c=(isroot?C_ROOT:C_PUCT)*__builtin_sqrtf((float)tot+1.0f);
  float fpu=q-FPU*__builtin_sqrtf(vis);
  for(int k=0;k<z->ne;k++){if(e[k].dead)continue;
    if(isroot&&forcepass&&e[k].mv<0&&e[k].n<2+tot/20)return k;
    if(z->pf&&z->n&&e[k].mv<0&&!e[k].n)return k; /* 直前がパス: 全員パスで終局した場合の採点を必ず読む */
    float v=(e[k].n?e[k].w/e[k].n:fpu)+c*e[k].p/(1+e[k].n);if(v>bv){bv=v;b=k;}}
  return b;
}
static int simulate(void){
  static Pos s;static i32 pe[MAXDEPTH],pn[MAXDEPTH];int d=0;s=R;pathn=0;int id=root;const float*u;
  for(;;){Node*z=&T->nd[id];
    if(z->term||d>=MAXDEPTH-2){u=z->u;break;}
    int k=sel(z,id==root);if(k<0){u=z->u;break;}
    Edge*e=&T->ed[z->e0+k];
    if(!play(&s,e->mv)){e->dead=1;continue;}
    pn[d]=id;pe[d]=z->e0+k;d++;
    if(e->child<0){int c=newnode();if(c<0)return 0;if(!expand(c,&s,0)){T->nn--;return 0;}e->child=c;id=c;u=T->nd[c].u;break;}
    id=e->child;}
  T->nd[id].n++;
  while(d--){Edge*e=&T->ed[pe[d]];e->n++;e->w+=u[T->nd[pn[d]].mover];T->nd[pn[d]].n++;}
  return 1;
}
/* 部分木を T1 側へ写して根を移す */
static int copysub(Tree*D,int id){
  if(D->nn>=MAXNODES)return -1;int m=D->nn++;D->nd[m]=T->nd[id];Node*z=&T->nd[id];if(z->ne==0)return m;
  D->nd[m].e0=D->ne;int e0=D->ne;D->ne+=z->ne;
  for(int k=0;k<z->ne;k++)D->ed[e0+k]=T->ed[z->e0+k];
  for(int k=0;k<z->ne;k++)if(T->ed[z->e0+k].child>=0)D->ed[e0+k].child=copysub(D,T->ed[z->e0+k].child);
  return m;
}
/* R は新しい局面に更新済み。child は旧根からの子（-1 なら作り直し） */
static void reroot(int child){
  Tree*D=T==&T0?&T1:&T0;D->nn=D->ne=0;
  if(child>=0&&T->nn<MAXNODES*9/10&&!T->nd[child].term){int r=copysub(D,child);T=D;root=r;}
  else{T->nn=T->ne=0;root=-1;}
}
static void ensure_root(void){
  if(root>=0){ /* 根の候補は間引かない。統計を引き継ぎ、残りを足す */
    Node old=T->nd[root];static Edge oe[MAXN+1];int on=old.ne;for(int k=0;k<on;k++)oe[k]=T->ed[old.e0+k];
    if(T->ne+N+1>MAXEDGES){root=-1;T->nn=T->ne=0;}
    else{expand(root,&R,1);Node*z=&T->nd[root];z->n=old.n;static i16 at[MAXN+1];
      for(int i=0;i<=N;i++)at[i]=-1;for(int k=0;k<z->ne;k++)at[T->ed[z->e0+k].mv+1]=(i16)k;
      for(int k=0;k<on;k++){int a=at[oe[k].mv+1];if(a>=0){Edge*e=&T->ed[z->e0+a];e->n=oe[k].n;e->w=oe[k].w;e->child=oe[k].child;}else z->n-=oe[k].n;}
      return;}
  }
  T->nn=T->ne=0;root=newnode();expand(root,&R,1);
}

/* ---------- JS 向け API ---------- */
static i32 io[MAXN*4+64]; static double seenbuf[MAXHIST];
EXPORT i32* hx_io(void){return io;}
EXPORT double* hx_seen(void){return seenbuf;}
/* io[0..N-1]=盤, io[N..2N-1]=根で禁止する点, その後 pc,turn,passes,out,last1,last2,seed,forcepass */
EXPORT i32 hx_set(i32 nseen){
  static i32 setN;if(setN!=N){setN=N;root=-1;}
  static Pos p;for(int i=0;i<N;i++){p.b[i]=(i8)io[i];rootbad[i]=(u8)io[N+i];}
  i32*g=io+2*N;p.pc=g[0];p.turn=g[1];p.passes=g[2];p.out=g[3];p.last1=g[4];p.last2=g[5];if(g[6])rs=(u32)g[6];forcepass=g[7];
  histn=nseen>MAXHIST?MAXHIST:nseen;for(int i=0;i<histn;i++)hist[i]=(u64)seenbuf[i];
  /* 旧根から数手以内に同じ局面があれば木を再利用する */
  int found=-1;
  if(root>=0&&R.pc==p.pc&&R.out==p.out){
    static struct{i32 id;Pos s;}q[2048];int h=0,t=0;q[t].id=root;q[t++].s=R;
    while(h<t&&found<0){Node*z=&T->nd[q[h].id];
      if(q[h].s.turn==p.turn&&q[h].s.passes==p.passes){int eq=1;for(int i=0;i<N&&eq;i++)eq=q[h].s.b[i]==p.b[i];if(eq){found=q[h].id;break;}}
      for(int k=0;k<z->ne&&t<2048;k++){Edge*e=&T->ed[z->e0+k];if(e->child<0)continue;
        if(e->mv>=0&&p.b[e->mv]!=q[h].s.turn)continue; /* 実際の盤に無い手はたどらない */
        q[t]=q[h];q[t].id=e->child;pathn=0;if(play(&q[t].s,e->mv))t++;}
      h++;}}
  int same=found==root&&found>=0;R=p;if(!same)reroot(found);ensure_root();return found>=0;
}
EXPORT i32 hx_run(i32 sims){for(int i=0;i<sims;i++)if(!simulate())return i;return sims;}
/* 根の結果: io に [mv,n] の組, 値は seenbuf に平均効用。返り値は候補数 */
EXPORT i32 hx_result(void){
  Node*z=&T->nd[root];int m=0;for(int k=0;k<z->ne;k++){Edge*e=&T->ed[z->e0+k];if(e->dead)continue;io[2*m]=e->mv;io[2*m+1]=e->n;
    seenbuf[2*m]=e->n?e->w/e->n:0;seenbuf[2*m+1]=e->p;m++;}return m;
}
EXPORT double* hx_eval(void){ /* [0..6]=席別勝率, [7..13]=席別予想得点 */
  for(int p=0;p<=MAXP;p++){seenbuf[p]=root_win[p];seenbuf[7+p]=root_sc[p];}return seenbuf;}
/* テスト・学習用: io の盤を採点（io[0..N-1]=持ち主, io[N..]=得点） */
EXPORT void hx_score(i32 pc){static i8 b[MAXN],o[MAXN];i16 sc[MAXP+1];for(int i=0;i<N;i++)b[i]=(i8)io[i];finalscore(b,pc,o,sc);
  for(int i=0;i<N;i++)io[i]=o[i];for(int p=0;p<=pc;p++)io[N+p]=sc[p];}
