"""Short, memory-only WASAPI measurement, using device capture timestamps."""
import ctypes as c
from ctypes import wintypes as w
from uuid import UUID
import time
import numpy as np

ptr=c.c_void_p
u32=c.c_uint32
u64=c.c_uint64
def guid(s):
    return c.create_string_buffer(UUID(s).bytes_le)
def check(hr):
    if hr<0:raise OSError("WASAPI HRESULT %08x"%(hr&0xffffffff))
def call(obj,i,*args):
    fn=c.cast(obj,c.POINTER(c.POINTER(ptr))).contents[i]
    check(c.WINFUNCTYPE(c.c_long,ptr,*[t for t,_ in args])(fn)(obj,*[v for _,v in args]))

def endpoint(flow):
    com=c.windll.ole32
    hr=com.CoInitializeEx(None,0)
    if hr not in (0,1,-2147417850):check(hr)
    enum=ptr()
    check(com.CoCreateInstance(guid('BCDE0395-E52F-467C-8E3D-C4579291692E'),None,1,guid('A95664D2-9614-4F35-A746-DE8DB63617E6'),c.byref(enum)))
    dev=ptr()
    call(enum,4,(u32,flow),(u32,0),(ptr,c.byref(dev)))
    return dev
def activate(dev,iid):
    obj=ptr()
    call(dev,3,(ptr,guid(iid)),(u32,23),(ptr,None),(ptr,c.byref(obj)))
    return obj
def output_muted():
    vol=activate(endpoint(0),'5CDF2C82-841E-4546-9722-0CF74078229A')
    muted=u32()
    call(vol,15,(ptr,c.byref(muted)))
    return bool(muted.value)
def levels():
    for flow in (0,1):
        vol=activate(endpoint(flow),'5CDF2C82-841E-4546-9722-0CF74078229A')
        level=c.c_float()
        call(vol,9,(ptr,c.byref(level)))
        print('out' if not flow else 'in',round(level.value,3))

def collect(ready,stop,blocks,raw=True):
    client=activate(endpoint(1),'726778CD-F60A-4EDA-82DE-E47610CD78AA')
    if raw:
        props=(u32*4)(16,0,0,1)
        call(client,16,(ptr,props))
    fmt=ptr()
    call(client,8,(ptr,c.byref(fmt)))
    dtype,channels,rate,_,align,bits=__import__('struct').unpack('<HHIIHH',c.string_at(fmt,16))
    if bits!=32 or align!=4*channels or rate!=48000:raise ValueError((dtype,channels,rate,align,bits))
    call(client,3,(u32,0),(u32,0),(u64,1000000),(u64,0),(ptr,fmt),(ptr,None))
    capture=ptr()
    call(client,14,(ptr,guid('C8ADBD64-E71E-48A0-A4DE-185C395CD317')),(ptr,c.byref(capture)))
    data=ptr()
    n,flags,dev,stamp=u32(),u32(),u64(),u64()
    call(client,10)
    begin=time.perf_counter()
    try:
        ready.set()
        while not stop.is_set() and time.perf_counter()-begin<13:
            call(capture,5,(ptr,c.byref(n)))
            if not n.value:
                time.sleep(.003)
                continue
            call(capture,3,*[(ptr,c.byref(v)) for v in (data,n,flags,dev,stamp)])
            try:
                x=np.zeros(n.value) if flags.value&2 else np.frombuffer(c.string_at(data,n.value*align),'<f4').reshape(-1,channels)[:,0].copy()
                blocks.append((stamp.value/1e7,x,flags.value))
            finally:
                call(capture,4,(u32,n.value))
    finally:
        call(client,11)
        for obj in (capture,client):
            c.WINFUNCTYPE(u32,ptr)(c.cast(obj,c.POINTER(c.POINTER(ptr))).contents[2])(obj)
if __name__=='__main__':levels()
