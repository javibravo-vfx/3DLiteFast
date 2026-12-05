#include "scene.h"
#include <QDir>
#include <QFileInfo>
#include <QElapsedTimer>
#include <QDebug>
#include <pxr/usd/usd/stage.h>
#include <pxr/usd/usd/primRange.h>
#include <pxr/usd/usdGeom/mesh.h>
#include <pxr/usd/usdGeom/cube.h>
#include <pxr/usd/usdGeom/sphere.h>
#include <pxr/usd/usdGeom/cone.h>
#include <pxr/usd/usdGeom/cylinder.h>
#include <pxr/usd/usdGeom/xformCache.h>
#include <pxr/usd/usdGeom/gprim.h>
#include <pxr/usd/usdGeom/imageable.h>
#include <pxr/usd/usdGeom/metrics.h>
#include <pxr/usd/usdGeom/tokens.h>
#include <pxr/usd/usdShade/materialBindingAPI.h>
#include <pxr/usd/usdShade/shader.h>
#include <pxr/base/vt/array.h>
#include <pxr/base/gf/vec3f.h>
#include <assimp/Importer.hpp>
#include <assimp/scene.h>
#include <assimp/postprocess.h>
#include <assimp/material.h>
#include <Alembic/AbcGeom/All.h>
#include <Alembic/AbcCoreFactory/All.h>
#include <functional>
PXR_NAMESPACE_USING_DIRECTIVE
namespace abc=Alembic::AbcGeom;
static const lite::Vec neutral{.64,.67,.71};
static lite::Vec vec(GfVec3d p){return {p[0],p[1],p[2]};}
static void node(Scene&s,Scene::Node n){if(s.nodes.size()<10000)s.nodes.push_back(std::move(n));else s.truncated=true;}
template<class Point,class Counts,class Indices,class Transform>
static void polygons(Scene&s,const Point&pts,const Counts&counts,const Indices&ids,Transform transform,lite::Vec color,bool reverse=false){
    size_t at=0;
    for(auto count:counts){
        if(s.vertices.size()>=Scene::maxVertices){s.truncated=true;return;}
        if(count<0||size_t(count)>ids.size()-at)return;
        if(count>=3){
            auto a=ids[at];
            for(int i=1;i<count-1;++i){
                auto b=ids[at+i],c=ids[at+i+1];
                if(a<0||b<0||c<0||size_t(a)>=pts.size()||size_t(b)>=pts.size()||size_t(c)>=pts.size())continue;
                if(reverse)std::swap(b,c);
                s.triangle(transform(pts[a]),transform(pts[b]),transform(pts[c]),color);
            }
        }
        at+=count;
    }
}
static lite::Vec usdColor(UsdPrim prim,UsdTimeCode time){
    VtVec3fArray colors;
    UsdGeomGprim g(prim);
    if(g&&g.GetDisplayColorAttr().Get(&colors,time)&&!colors.empty())return vec(GfVec3d(colors[0]));
    return neutral;
}
static void usd(Scene&s,bool full,double requested){
    auto stage=UsdStage::Open(QDir::fromNativeSeparators(s.path).toUtf8().toStdString(),full?UsdStage::LoadAll:UsdStage::LoadNone);
    if(!stage){s.error="OpenUSD could not open the scene.";return;}
    s.opened=true;s.zUp=UsdGeomGetStageUpAxis(stage)==UsdGeomTokens->z;
    s.start=stage->GetStartTimeCode();s.end=stage->GetEndTimeCode();
    s.time=std::isfinite(requested)?requested:s.start;
    auto time=stage->HasAuthoredTimeCodeRange()?UsdTimeCode(s.time):UsdTimeCode::Default();
    UsdGeomXformCache xforms(time);
    for(auto prim:stage->TraverseAll()){
        node(s,{QString::fromStdString(prim.GetName().GetString()),QString::fromStdString(prim.GetTypeName().GetString()),QString::fromStdString(prim.GetPath().GetString()),QString::fromStdString(prim.GetPath().GetParentPath().GetString())});
    }
    // Instance proxies expose referenced geometry with the correct world transform.
    for(auto prim:UsdPrimRange::Stage(stage,UsdTraverseInstanceProxies())){
        if(s.vertices.size()>=Scene::maxVertices){s.truncated=true;break;}
        UsdGeomImageable img(prim);
        if(!img||img.ComputeVisibility(time)==UsdGeomTokens->invisible||img.ComputePurpose()==UsdGeomTokens->guide)continue;
        auto matrix=xforms.GetLocalToWorldTransform(prim);
        auto transform=[&](auto p){return vec(matrix.Transform(GfVec3d(p[0],p[1],p[2])));};
        auto color=usdColor(prim,time);
        if(auto mesh=UsdGeomMesh(prim)){
            VtVec3fArray p;VtIntArray c,i;TfToken orientation;
            mesh.GetPointsAttr().Get(&p,time);mesh.GetFaceVertexCountsAttr().Get(&c,time);mesh.GetFaceVertexIndicesAttr().Get(&i,time);
            mesh.GetOrientationAttr().Get(&orientation,time);
            polygons(s,p,c,i,transform,color,orientation==UsdGeomTokens->leftHanded);
        }else if(auto cube=UsdGeomCube(prim)){
            double size=2;cube.GetSizeAttr().Get(&size,time);float v=float(size*.5);
            std::vector<GfVec3f>p={{-v,-v,-v},{v,-v,-v},{v,v,-v},{-v,v,-v},{-v,-v,v},{v,-v,v},{v,v,v},{-v,v,v}};
            std::vector<int> c(6,4),i={0,3,2,1,4,5,6,7,0,1,5,4,3,7,6,2,0,4,7,3,1,2,6,5};
            polygons(s,p,c,i,transform,color);
        }else if(auto sphere=UsdGeomSphere(prim)){
            double r=1;sphere.GetRadiusAttr().Get(&r,time);
            auto point=[&](int x,int y){double a=2*lite::pi*x/32,b=lite::pi*y/16;return transform(GfVec3d(r*std::sin(b)*std::cos(a),r*std::cos(b),r*std::sin(b)*std::sin(a)));};
            for(int y=0;y<16;y++)for(int x=0;x<32;x++){auto a=point(x,y),b=point(x+1,y),c=point(x+1,y+1),d=point(x,y+1);s.triangle(a,b,c,color);s.triangle(a,c,d,color);}
        }else if(prim.IsA<UsdGeomCone>()||prim.IsA<UsdGeomCylinder>()){
            double r=1,h=2;TfToken axis=UsdGeomTokens->z;bool cone=prim.IsA<UsdGeomCone>();
            prim.GetAttribute(TfToken("radius")).Get(&r,time);prim.GetAttribute(TfToken("height")).Get(&h,time);prim.GetAttribute(TfToken("axis")).Get(&axis,time);
            auto point=[&](double angle,double rad,double z){double x=rad*std::cos(angle),y=rad*std::sin(angle);return transform(axis==UsdGeomTokens->y?GfVec3d(x,z,y):axis==UsdGeomTokens->x?GfVec3d(z,x,y):GfVec3d(x,y,z));};
            for(int i=0;i<32;i++){double a=2*lite::pi*i/32,b=2*lite::pi*(i+1)/32;auto p=point(a,r,-h*.5),q=point(b,r,-h*.5),u=point(b,cone?0:r,h*.5),v=point(a,cone?0:r,h*.5);s.triangle(p,q,u,color);if(!cone){s.triangle(p,u,v,color);s.triangle(point(0,0,h*.5),v,u,color);}s.triangle(point(0,0,-h*.5),q,p,color);}
        }
    }
}
static void assimp(Scene&s){
    Assimp::Importer importer;
    auto sc=importer.ReadFile(s.path.toUtf8().constData(),aiProcess_Triangulate|aiProcess_JoinIdenticalVertices|aiProcess_SortByPType|aiProcess_PreTransformVertices);
    if(!sc||!sc->mRootNode){s.error=QString::fromUtf8(importer.GetErrorString());return;}
    s.opened=true;
    for(unsigned j=0;j<sc->mNumMeshes;++j){
        auto m=sc->mMeshes[j];auto name=QString::fromUtf8(m->mName.C_Str());if(name.isEmpty())name=QString("Mesh %1").arg(j+1);
        node(s,{name,"Mesh",QString("/%1").arg(j),"/"});
        aiColor4D c;lite::Vec color=neutral;
        if(m->mMaterialIndex<sc->mNumMaterials){
            auto mat=sc->mMaterials[m->mMaterialIndex];
            if(aiGetMaterialColor(mat,AI_MATKEY_BASE_COLOR,&c)==AI_SUCCESS||aiGetMaterialColor(mat,AI_MATKEY_COLOR_DIFFUSE,&c)==AI_SUCCESS)color={c.r,c.g,c.b};
        }
        for(unsigned i=0;i<m->mNumFaces;i++){
            if(s.vertices.size()>=Scene::maxVertices){s.truncated=true;break;}
            const auto&f=m->mFaces[i];if(f.mNumIndices!=3)continue;
            auto p=[&](unsigned k){auto v=m->mVertices[f.mIndices[k]];return lite::Vec{v.x,v.y,v.z};};
            s.triangle(p(0),p(1),p(2),color);
        }
    }
}
static void alembic(Scene&s,double requested){
    Alembic::AbcCoreFactory::IFactory factory;
    factory.setPolicy(Alembic::Abc::ErrorHandler::kThrowPolicy);
    auto archive=factory.getArchive(s.path.toUtf8().constData());
    if(!archive.valid()){s.error="Invalid or unsupported Alembic archive.";return;}
    s.opened=true;
    std::function<void(abc::IObject,Imath::M44d,QString)> visit;
    visit=[&](abc::IObject obj,Imath::M44d world,QString parent){
        auto name=QString::fromStdString(obj.getName()),path=parent+"/"+name;
        const auto&head=obj.getHeader();
        if(abc::IXform::matches(head)){
            abc::IXform x(obj,abc::kWrapExisting);auto&schema=x.getSchema();
            if(schema.getNumSamples()){
                abc::XformSample sample;schema.get(sample,abc::ISampleSelector(std::isfinite(requested)?requested:0.0));
                world=sample.getInheritsXforms()?sample.getMatrix()*world:sample.getMatrix();
            }
            node(s,{name,"Xform",path,parent});
        } else if(abc::IPolyMesh::matches(head)){
            abc::IPolyMesh mesh(obj,abc::kWrapExisting);auto&schema=mesh.getSchema();
            node(s,{name,"Mesh",path,parent});
            if(schema.getNumSamples()){
                abc::IPolyMeshSchema::Sample sample;schema.get(sample,abc::ISampleSelector(std::isfinite(requested)?requested:0.0));
                auto points=sample.getPositions();auto counts=sample.getFaceCounts();auto ids=sample.getFaceIndices();
                if(points&&counts&&ids){
                    // Alembic sample arrays have pointer storage, exposed here as vector views.
                    std::vector<Imath::V3f> p(points->get(),points->get()+points->size());
                    std::vector<int> c(counts->get(),counts->get()+counts->size()),i(ids->get(),ids->get()+ids->size());
                    polygons(s,p,c,i,[&](Imath::V3f v){Imath::V3d out;world.multVecMatrix(Imath::V3d(v.x,v.y,v.z),out);return lite::Vec{out.x,out.y,out.z};},neutral);
                }
            }
        }
        for(size_t i=0;i<obj.getNumChildren();++i)visit(obj.getChild(i),world,path);
    };
    Imath::M44d identity;identity.makeIdentity();auto top=archive.getTop();
    for(size_t i=0;i<top.getNumChildren();++i)visit(top.getChild(i),identity,"");
}
Scene readScene(QString path,bool full,double requested){
    Scene s;s.path=path;s.full=full;
    try{
        auto ext=QFileInfo(path).suffix().toLower();
        if(ext=="obj"||ext=="glb"||ext=="gltf")assimp(s);
        else if(ext=="abc")alembic(s,requested);
        else usd(s,full,requested);
        s.finish();
    }catch(const std::exception&e){s.opened=false;s.error=QString::fromUtf8(e.what());}
    catch(...){s.opened=false;s.error="Unexpected loader error.";}
    return s;
}
