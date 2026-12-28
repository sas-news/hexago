/* 自己対戦データ生成: selfplay weights out.bin seconds seed sizemix(9,13,19,25 の重み) visits nopass */
#include "hexnet.c"
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <time.h>
typedef struct {Pos s; float pol[MAXN+1];} Rec;
static Rec rec[1200];
static double now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec+t.tv_nsec*1e-9;}
static double gammas(double a){ if(a<1)return gammas(a+1)*pow(rndf()+1e-9,1/a);
  double d=a-1/3.,c=1/sqrt(9*d);for(;;){double u1=rndf()+1e-9,u2=rndf(),x=sqrt(-2*log(u1))*cos(6.2831853*u2),v=1+c*x;if(v<=0)continue;v=v*v*v;if(log(rndf()+1e-9)<0.5*x*x+d-d*v+d*log(v))return d*v;}}
static void noise(void){Node*z=&T->nd[root];Edge*e=T->ed+z->e0;double g[MAXN+1],t=0,a=10.0/z->ne;
  for(int k=0;k<z->ne;k++){g[k]=gammas(a);t+=g[k];}
  for(int k=0;k<z->ne;k++)e[k].p=0.75f*e[k].p+0.25f*(float)(g[k]/t);}
int main(int c,char**v){
  FILE*f=fopen(v[1],"rb");if(!f||fread(W,4,NW,f)!=NW){fprintf(stderr,"weights\n");return 1;}fclose(f);
  FILE*o=fopen(v[2],"ab");double end=now()+atof(v[3]);rs=(u32)atoi(v[4])*2654435761u|1;for(int i=0;i<20;i++)rnd();
  double mix[4],tot=0;sscanf(v[5],"%lf,%lf,%lf,%lf",mix,mix+1,mix+2,mix+3);for(int i=0;i<4;i++)tot+=mix[i];
  int full=atoi(v[6]);nopass=atoi(v[7]);static const int SZ[4]={9,13,19,25};long games=0,samples=0,moves=0;double ms=0;int first[7]={0};int gc[7]={0};
  while(now()<end){
    double x=rndf()*tot;int k=0;while(k<3&&x>=mix[k])x-=mix[k++];hx_init(SZ[k]);
    float r=rndf();int pc=r<.20?2:r<.62?3:r<.84?4:r<.92?5:6; /* 実際の対局は3人以上が中心 */
    memset(&R,0,sizeof R);R.pc=pc;R.turn=1;R.last1=R.last2=-1;histn=0;T->nn=T->ne=0;root=-1;
    int rn=0,m=0,cap=N*8/5+20,ropen=rnd()%(3+N/20),over=0,stones=0;S_W=0.4f;
    if(rndf()<0.08){int h=rnd()%(N/8);while(h--){int i=rnd()%N;if(!R.b[i]&&put(R.b,i,1+rnd()%pc)<0){};}}
    for(;m<cap&&!over;m++){
      if(pc>2&&nactive(&R)>2&&rndf()<0.0006f){R.out|=1<<R.turn;R.turn=nextp(&R,R.turn);R.passes=0;root=-1;}
      stones=0;for(int i=0;i<N;i++)stones+=R.b[i]!=0;
      forcepass=0;
      int isfull=m>=ropen&&rndf()<0.25f;int vis=m<ropen?1:isfull?full:full/5;
      if(isfull)root=-1;
      ensure_root();if(isfull)noise();
      Node*z=&T->nd[root];while(z->n<vis&&simulate()){}
      z=&T->nd[root];Edge*e=T->ed+z->e0;int b=0,tn=0;
      for(int j=0;j<z->ne;j++){tn+=e[j].n;if(e[j].n>e[b].n)b=j;}
      int ch=b;
      if(m<ropen||tn==0){float y=rndf();ch=b;for(int j=0;j<z->ne;j++){if(e[j].mv<0)continue;y-=e[j].p;if(y<=0){ch=j;break;}}}
      else{
        if(m<N/6){double te=1.0/0.8,s=0;for(int j=0;j<z->ne;j++)s+=pow(e[j].n,te);double y=rndf()*s;for(int j=0;j<z->ne;j++){y-=pow(e[j].n,te);if(y<=0&&e[j].n){ch=j;break;}}}
        if(stones<N*2/5&&e[ch].mv<0){int b2=-1;for(int j=0;j<z->ne;j++)if(e[j].mv>=0&&(b2<0||e[j].n>e[b2].n||(e[j].n==e[b2].n&&e[j].p>e[b2].p)))b2=j;if(b2>=0)ch=b2;}
      }
      if(isfull&&tn>1&&rn<1200){Rec*q=&rec[rn++];q->s=R;memset(q->pol,0,sizeof q->pol);
        for(int j=0;j<z->ne;j++){float t=(float)e[j].n/tn;q->pol[e[j].mv<0?N:e[j].mv]=t;}
        }
      int mv=e[ch].mv,child=e[ch].child;pathn=0;
      if(!play(&R,mv)){fprintf(stderr,"illegal root move\n");break;}
      if(mv>=0&&histn<MAXHIST)hist[histn++]=hashb(R.b);
      if(R.passes>=nactive(&R))over=1;else reroot(isfull?-1:child);
    }
    static i8 own[MAXN];i16 sc[MAXP+1];finalscore(R.b,pc,own,sc);int bs=-1,w=0;
    for(int p=1;p<=pc;p++)if(!(R.out>>p&1)&&sc[p]>bs)bs=sc[p];
    for(int p=1;p<=pc;p++)if(!(R.out>>p&1)&&sc[p]==bs)w|=1<<p;
    /* 投了席が途中で増えた対局では、その前の局面の勝敗は最終の参加者で数える */
    for(int i=0;i<rn;i++){Rec*q=&rec[i];i16 h[8]={(i16)N,(i16)pc,(i16)q->s.turn,(i16)q->s.passes,(i16)q->s.out,(i16)q->s.last1,(i16)q->s.last2,(i16)w};
      fwrite(h,2,8,o);fwrite(q->s.b,1,N,o);fwrite(own,1,N,o);u8 pq[MAXN+1];for(int j=0;j<=N;j++)pq[j]=(u8)(q->pol[j]*255+0.5f);fwrite(pq,1,N+1,o);}
    fflush(o);games++;samples+=rn;moves+=m;ms+=(double)m/N;if(pc==2){gc[2]++;first[2]+=w==2;}
    if(getenv("SHOW")&&games<=atoi(getenv("SHOW")))fprintf(stderr,"N%d pc%d moves %d stones %d over %d sc %d %d %d\n",N,pc,m,stones,over,sc[1],sc[2],sc[3]);
  }
  printf("games %ld samples %ld moves/N %.2f p1win(2p) %.2f\n",games,samples,ms/(games?games:1),gc[2]?(double)first[2]/gc[2]:0);
  return 0;
}
