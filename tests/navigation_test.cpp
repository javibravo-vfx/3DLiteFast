#include "../src/navigation.h"
#ifdef NDEBUG
#undef NDEBUG
#endif
#include <cassert>
#include <iostream>
using namespace lite;
int main(){
    assert(gesture(Profile::Maya,Button::Left,true,false,false,false)==Drag::Orbit);
    assert(gesture(Profile::Maya,Button::Right,true,false,false,false)==Drag::Dolly);
    assert(gesture(Profile::Max,Button::Middle,true,false,false,false)==Drag::Orbit);
    assert(gesture(Profile::Max,Button::Middle,false,false,false,false)==Drag::Pan);
    assert(gesture(Profile::Blender,Button::Middle,false,true,false,false)==Drag::Pan);
    assert(gesture(Profile::Blender,Button::Middle,false,false,true,false)==Drag::Dolly);
    assert(gesture(Profile::Houdini,Button::Left,false,false,false,true)==Drag::Orbit);
    for(auto p:{Profile::Maya,Profile::Max,Profile::Blender,Profile::Houdini})
        assert(gesture(p,Button::Right,false,false,false,false)==Drag::Fly);
    for(bool z:{false,true}){
        Camera c;c.zUp=z;c.frame({2,3,4},2,1.7);
        assert(c.distance>2);auto eye=c.position();
        c.look(30,20);assert((c.position()-eye).length()<1e-9);
        auto old=c.position();c.fly(1,0,0,0.1,false);assert((c.position()-old).length()>0);
        auto d=c.distance;c.dolly(1);assert(c.distance<d);
        c.orbit(0,1e6);assert(c.pitch<=1.54);
        c.frame({},2,.3);assert(c.distance>10);
    }
    std::cout<<"Navigation policy and camera math: PASS\n";
}
