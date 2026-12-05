#pragma once
#include "navigation.h"
#include <QString>
#include <QFile>
#include <QDataStream>
#include <QJsonDocument>
#include <QJsonObject>
#include <vector>
#include <limits>
#include <cmath>
#include <cstdint>

struct Vertex { float x,y,z,nx,ny,nz,r,g,b; };
struct Scene {
    QString path,error;
    bool opened=false,zUp=false,full=false,truncated=false;
    double start=0,end=0,time=0;
    lite::Vec center{};
    double radius=1;
    struct Node {QString name,type,path,parent;};
    std::vector<Node> nodes;
    std::vector<Vertex> vertices;
    lite::Vec lo{1e300,1e300,1e300},hi{-1e300,-1e300,-1e300};
    static constexpr size_t maxVertices=6000000;
    void triangle(lite::Vec a,lite::Vec b,lite::Vec c,lite::Vec color) {
        if(vertices.size()+3>maxVertices){truncated=true;return;}
        const auto n=lite::cross(b-a,c-a).unit();
        if(!std::isfinite(a.length())||!std::isfinite(b.length())||!std::isfinite(c.length())||n.length()<.5)return;
        for(auto p:{a,b,c}){
            lo={std::min(lo.x,p.x),std::min(lo.y,p.y),std::min(lo.z,p.z)};
            hi={std::max(hi.x,p.x),std::max(hi.y,p.y),std::max(hi.z,p.z)};
            vertices.push_back({float(p.x),float(p.y),float(p.z),float(n.x),float(n.y),float(n.z),float(color.x),float(color.y),float(color.z)});
        }
    }
    void finish(){
        if(!vertices.empty()){
            center=(lo+hi)*.5;radius=std::max(1e-7,(hi-lo).length()*.5);
        }
    }
};
inline bool writeScene(const Scene&s,const QString&path){
    QFile f(path);if(!f.open(QIODevice::WriteOnly))return false;
    QDataStream d(&f);d.setVersion(QDataStream::Qt_6_0);
    d<<quint32(0x33444c46)<<s.path<<s.error<<s.opened<<s.zUp<<s.full<<s.truncated
      <<s.start<<s.end<<s.time<<s.center.x<<s.center.y<<s.center.z<<s.radius<<quint32(s.nodes.size());
    for(auto&n:s.nodes)d<<n.name<<n.type<<n.path<<n.parent;
    d<<quint32(s.vertices.size());
    auto size=qint64(s.vertices.size()*sizeof(Vertex));
    return d.status()==QDataStream::Ok && f.write(reinterpret_cast<const char*>(s.vertices.data()),size)==size;
}
inline Scene loadScene(const QString&path){
    Scene s;QFile f(path);
    if(!f.open(QIODevice::ReadOnly)){s.error="Cannot read loader output.";return s;}
    QDataStream d(&f);d.setVersion(QDataStream::Qt_6_0);
    quint32 magic=0,n=0,v=0;d>>magic;
    if(magic!=0x33444c46){s.error="Invalid loader output.";return s;}
    d>>s.path>>s.error>>s.opened>>s.zUp>>s.full>>s.truncated
      >>s.start>>s.end>>s.time>>s.center.x>>s.center.y>>s.center.z>>s.radius>>n;
    if(n>10000){s.opened=false;s.error="Invalid node count.";return s;}
    for(quint32 i=0;i<n;++i){Scene::Node node;d>>node.name>>node.type>>node.path>>node.parent;s.nodes.push_back(std::move(node));}
    d>>v;auto bytes=qint64(v)*sizeof(Vertex);
    if(d.status()!=QDataStream::Ok||v>Scene::maxVertices||v%3||f.bytesAvailable()!=bytes){
        s.opened=false;s.error="Incomplete loader output.";return s;
    }
    s.vertices.resize(v);
    if(f.read(reinterpret_cast<char*>(s.vertices.data()),bytes)!=bytes){s.opened=false;s.error="Incomplete geometry.";}
    return s;
}
Scene readScene(QString path,bool full,double requestedTime);
