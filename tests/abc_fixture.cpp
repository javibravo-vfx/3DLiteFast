#include <Alembic/AbcGeom/All.h>
#include <Alembic/AbcCoreOgawa/All.h>
#include <iostream>
int main(int argc,char**argv){
    if(argc!=2)return 2;
    using namespace Alembic::AbcGeom;
    OArchive archive(Alembic::AbcCoreOgawa::WriteArchive(),argv[1]);
    OPolyMesh mesh(archive.getTop(),"Triangle");
    Imath::V3f points[]={{0,0,0},{1,0,0},{0,1,0}};
    int32_t ids[]={0,1,2},counts[]={3};
    OPolyMeshSchema::Sample sample(P3fArraySample(points,3),Int32ArraySample(ids,3),Int32ArraySample(counts,1));
    mesh.getSchema().set(sample);
    return 0;
}
