#pragma once
#include <algorithm>
#include <cmath>
namespace lite {
constexpr double pi=3.14159265358979323846;
struct Vec { double x=0,y=0,z=0;
    Vec operator+(Vec b)const{return{x+b.x,y+b.y,z+b.z};}
    Vec operator-(Vec b)const{return{x-b.x,y-b.y,z-b.z};}
    Vec operator*(double s)const{return{x*s,y*s,z*s};}
    double length()const{return std::sqrt(x*x+y*y+z*z);}
    Vec unit()const{double n=length();return n>1e-15?*this*(1/n):Vec{};}
};
inline Vec cross(Vec a,Vec b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
enum class Profile { Maya, Max, Blender, Houdini };
enum class Button { Left, Middle, Right, Other };
enum class Drag { None, Orbit, Pan, Dolly, Fly };
inline Drag gesture(Profile p,Button b,bool alt,bool shift,bool ctrl,bool space){
    if(p==Profile::Maya && alt){
        if(b==Button::Left)return Drag::Orbit;
        if(b==Button::Middle)return Drag::Pan;
        if(b==Button::Right)return Drag::Dolly;
    }
    if(p==Profile::Max && b==Button::Middle)return alt?Drag::Orbit:Drag::Pan;
    if(p==Profile::Blender && b==Button::Middle)return ctrl?Drag::Dolly:shift?Drag::Pan:Drag::Orbit;
    if(p==Profile::Houdini && (space||alt)){
        if(b==Button::Left)return Drag::Orbit;
        if(b==Button::Middle)return Drag::Pan;
        if(b==Button::Right)return Drag::Dolly;
    }
    if(b==Button::Right&&!alt&&!space)return Drag::Fly;
    return Drag::None;
}
struct Camera {
    Vec center{}; double yaw=0.65,pitch=0.35,distance=6,radius=1;
    bool zUp=false;
    Vec upAxis()const{return zUp?Vec{0,0,1}:Vec{0,1,0};}
    Vec offset()const{
        const double c=std::cos(pitch);
        return zUp?Vec{c*std::sin(yaw),-c*std::cos(yaw),std::sin(pitch)}
                  :Vec{c*std::sin(yaw),std::sin(pitch),c*std::cos(yaw)};
    }
    Vec position()const{return center+offset()*distance;}
    Vec forward()const{return offset()*-1;}
    Vec right()const{return cross(forward(),upAxis()).unit();}
    Vec up()const{return cross(right(),forward()).unit();}
    void frame(Vec c,double r,double aspect){
        center=c;radius=std::clamp(r,1e-7,1e12);
        const double half=std::atan(std::tan(45*pi/360)*std::min(1.,std::max(.01,aspect)));
        distance=radius/std::sin(half)*1.12;
    }
    void orbit(double dx,double dy){yaw=std::remainder(yaw-dx*.006,2*pi);pitch=std::clamp(pitch+dy*.006,-1.54,1.54);}
    void pan(double dx,double dy,double h){
        double s=2*distance*std::tan(45*pi/360)/std::max(1.,h);
        center=center+right()*(-dx*s)+up()*(dy*s);
    }
    void dolly(double steps){distance=std::clamp(distance*std::exp(std::clamp(-steps*.15,-10.,10.)),radius*1e-4,radius*1e5);}
    void look(double dx,double dy){Vec eye=position();orbit(dx,-dy);center=eye+forward()*distance;}
    void fly(double f,double r,double vertical,double seconds,bool fast){
        Vec v=forward()*f+right()*r+upAxis()*vertical;
        if(v.length()>0) center=center+v.unit()*(std::max(radius,distance*.35)*seconds*(fast?4.:1.));
    }
};
}
