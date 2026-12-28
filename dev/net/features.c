/* 学習側（train.py）から ctypes で呼ぶ特徴量生成。探索と同じ feats() を使う */
#include "hexnet.c"
void fx_batch(int size,int n,const i16*h,const i8*b,float*out){hx_init(size);
  for(int k=0;k<n;k++){static Pos s;const i16*q=h+8*k;s.pc=q[1];s.turn=q[2];s.passes=q[3];s.out=q[4];s.last1=q[5];s.last2=q[6];
    memcpy(s.b,b+(long)k*N,N);feats(&s,out+(long)k*N*NF);}}
int fx_nw(void){return NW;}
void fx_forward(int size,const float*w,const float*in,float*pol,float*own,float*win){hx_init(size);memcpy(W,w,sizeof W);memcpy(IN,in,sizeof(float)*N*NF);
  forward();memcpy(pol,o_pol,4*(N+1));memcpy(own,o_own,4*N*OWN);memcpy(win,o_win,4*MAXP);}
