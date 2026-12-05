// 3D Lite Fast: standalone, read-only USD viewer. OpenUSD/Hydra owns scene evaluation.
#include "navigation.h"
#include <QApplication>
#include <QMainWindow>
#include <QOpenGLWidget>
#include <QOpenGLFunctions>
#include <QSurfaceFormat>
#include <QOpenGLContext>
#include <QFileDialog>
#include <QFileInfo>
#include <QToolBar>
#include <QComboBox>
#include <QLabel>
#include <QTreeWidget>
#include <QSplitter>
#include <QStatusBar>
#include <QMouseEvent>
#include <QWheelEvent>
#include <QKeyEvent>
#include <QDragEnterEvent>
#include <QDropEvent>
#include <QMimeData>
#include <QTimer>
#include <QElapsedTimer>
#include <QFutureWatcher>
#include <QtConcurrent/QtConcurrentRun>
#include <QShortcut>
#include <QSettings>
#include <QSet>
#include <QUrl>
#include <QMessageBox>
#include <QSlider>
#include <QSignalBlocker>
#include <QAction>
#include <QCloseEvent>
#include <QHash>
#include <QPalette>
#include <QColor>
#include <QCursor>
#include <cstdint>
#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <memory>
#include <string>
#include <vector>
#include <exception>
#include <pxr/base/gf/frustum.h>
#include <pxr/base/plug/registry.h>
#include <pxr/base/gf/matrix4d.h>
#include <pxr/base/gf/vec4f.h>
#include <pxr/base/vt/value.h>
#include <pxr/usd/usd/stage.h>
#include <pxr/usd/usd/primRange.h>
#include <pxr/usd/usdGeom/bboxCache.h>
#include <pxr/usd/usdGeom/metrics.h>
#include <pxr/usd/usdGeom/tokens.h>
#include <pxr/usdImaging/usdImagingGL/engine.h>
#include <pxr/usdImaging/usdImagingGL/renderParams.h>
#include <pxr/imaging/glf/simpleLight.h>
#include <pxr/imaging/glf/simpleMaterial.h>
#include <pxr/imaging/hgi/tokens.h>
PXR_NAMESPACE_USING_DIRECTIVE

static GfVec3d gf(lite::Vec v){return {v.x,v.y,v.z};}
static lite::Vec vec(GfVec3d v){return {v[0],v[1],v[2]};}
struct Scene {
    UsdStageRefPtr stage;
    lite::Vec center{};
    double radius=1;
    bool zUp=false;
    QString path,error;
    bool full=false;
    struct Node {QString name,type,path,parent;};
    std::vector<Node> nodes;
    bool truncated=false;
};
static Scene readScene(QString path,bool full){
    Scene r; r.path=path;r.full=full;
    try {
        r.stage=UsdStage::Open(QDir::fromNativeSeparators(path).toUtf8().toStdString(),full?UsdStage::LoadAll:UsdStage::LoadNone);
        if(!r.stage){r.error="OpenUSD could not open the scene.";return r;}
        r.zUp=UsdGeomGetStageUpAxis(r.stage)==UsdGeomTokens->z;
        UsdGeomBBoxCache bounds(UsdTimeCode::Default(),{UsdGeomTokens->default_,UsdGeomTokens->proxy,UsdGeomTokens->render},true);
        auto box=bounds.ComputeWorldBound(r.stage->GetPseudoRoot()).ComputeAlignedRange();
        if(!box.IsEmpty()){
            auto c=box.GetMidpoint();auto a=box.GetSize();
            if(std::isfinite(c.GetLength())&&std::isfinite(a.GetLength())){
                r.center=vec(c);r.radius=std::max(1e-7,a.GetLength()*.5);
            }
        }
        for(auto prim:r.stage->TraverseAll()){
            if(r.nodes.size()==10000){r.truncated=true;break;}
            r.nodes.push_back({QString::fromStdString(prim.GetName().GetString()),
                QString::fromStdString(prim.GetTypeName().GetString()),
                QString::fromStdString(prim.GetPath().GetString()),
                QString::fromStdString(prim.GetPath().GetParentPath().GetString())});
        }
    }catch(const std::exception&e){r.error=QString::fromUtf8(e.what());r.stage.Reset();}
    catch(...){r.error="Unexpected USD error.";r.stage.Reset();}
    return r;
}
class Viewport final:public QOpenGLWidget,protected QOpenGLFunctions {
public:
    lite::Camera cam;
    lite::Profile profile=lite::Profile::Maya;
    UsdStageRefPtr stage;
    std::unique_ptr<UsdImagingGLEngine> engine;
    QString rendererError;
    int mode=0;
    bool sceneLights=false,proxy=true;
    double time=0;
    bool timeSample=false;
    SdfPath selected;
    QTimer tick;
    QElapsedTimer elapsed;
    QSet<int> keys;
    lite::Drag drag=lite::Drag::None;
    QPointF last;
    bool space=false,changedStage=false;
    explicit Viewport(QWidget*p=nullptr):QOpenGLWidget(p){
        setFocusPolicy(Qt::StrongFocus);setMouseTracking(true);
        tick.setInterval(16);
        connect(&tick,&QTimer::timeout,this,[this]{
            const double dt=std::clamp(elapsed.restart()/1000.,0.,.1);
            auto pressed=[this](int k){return keys.contains(k)?1.:0.;};
            double f=pressed(Qt::Key_W)-pressed(Qt::Key_S);
            double r=pressed(Qt::Key_D)-pressed(Qt::Key_A);
            double v=pressed(Qt::Key_E)-pressed(Qt::Key_Q);
            if(f||r||v){cam.fly(f,r,v,dt,keys.contains(Qt::Key_Shift));update();}
        });
    }
    ~Viewport()override{
        if(context())disconnect(context(),nullptr,this,nullptr);
        if(context()&&context()->isValid()){makeCurrent();engine.reset();doneCurrent();}
    }
    void setScene(const Scene&s){
        stage=s.stage;cam.zUp=s.zUp;cam.frame(s.center,s.radius,aspect());
        selected=SdfPath();timeSample=false;changedStage=true;update();
    }
    double aspect()const{return std::max(1,width())/double(std::max(1,height()));}
    void frame(lite::Vec c,double r){cam.frame(c,r,aspect());update();}
    void select(const QString&p){selected=p.isEmpty()?SdfPath():SdfPath(p.toUtf8().toStdString());update();}
    void frameSelected(){
        if(!stage||selected.IsEmpty())return;
        auto prim=stage->GetPrimAtPath(selected);if(!prim)return;
        UsdGeomBBoxCache b(timeSample?UsdTimeCode(time):UsdTimeCode::Default(),
            {UsdGeomTokens->default_,UsdGeomTokens->proxy,UsdGeomTokens->render},true);
        auto v=b.ComputeWorldBound(prim).ComputeAlignedRange();
        if(!v.IsEmpty()&&std::isfinite(v.GetSize().GetLength()))frame(vec(v.GetMidpoint()),v.GetSize().GetLength()*.5);
    }
protected:
    void initializeGL()override{
        initializeOpenGLFunctions();
        connect(context(),&QOpenGLContext::aboutToBeDestroyed,this,[this]{makeCurrent();engine.reset();doneCurrent();},Qt::DirectConnection);
        auto f=context()->format();
        if(f.majorVersion()<4||(f.majorVersion()==4&&f.minorVersion()<5))
            rendererError="OpenGL 4.5 is required. Check your GPU driver.";
    }
    void paintGL()override{
        glClearColor(.055f,.058f,.065f,1);glClear(GL_COLOR_BUFFER_BIT|GL_DEPTH_BUFFER_BIT);
        if(!stage||!rendererError.isEmpty())return;
        try {
            if(changedStage){engine.reset();changedStage=false;}
            if(!engine){
                engine=std::make_unique<UsdImagingGLEngine>();
                if(!engine->SetRendererPlugin(TfToken("HdStormRendererPlugin"))){
                    engine.reset();rendererError="Hydra Storm renderer not found.";return;
                }
            }
            int w=std::max(1,int(width()*devicePixelRatioF())),h=std::max(1,int(height()*devicePixelRatioF()));
            auto eye=cam.position();GfMatrix4d view(1.);view.SetLookAt(gf(eye),gf(cam.center),gf(cam.upAxis()));
            double nearD=std::max(cam.radius*1e-5,cam.distance*.001);
            double farD=std::max(nearD*10,cam.distance+cam.radius*100);
            GfFrustum frustum;frustum.SetPerspective(45.,true,w/double(h),nearD,farD);
            engine->SetRenderBufferSize(GfVec2i(w,h));
            engine->SetRenderViewport(GfVec4d(0,0,w,h));
            engine->SetCameraState(view,frustum.ComputeProjectionMatrix());
            engine->SetPresentationOutput(HgiTokens->OpenGL,VtValue(uint32_t(defaultFramebufferObject())));
            GlfSimpleLight light;
            light.SetPosition(GfVec4f(float(eye.x),float(eye.y),float(eye.z),1));
            light.SetDiffuse(GfVec4f(.88f,.88f,.88f,1));
            GlfSimpleMaterial mat;
            engine->SetLightingState(GlfSimpleLightVector{light},mat,GfVec4f(.22f,.22f,.22f,1));
            if(selected.IsEmpty())engine->ClearSelected();else engine->SetSelected(SdfPathVector{selected});
            UsdImagingGLRenderParams p;
            p.frame=timeSample?UsdTimeCode(time):UsdTimeCode::Default();
            p.drawMode=mode==2?UsdImagingGLDrawMode::DRAW_WIREFRAME:UsdImagingGLDrawMode::DRAW_SHADED_SMOOTH;
            p.enableLighting=mode!=2;p.enableSceneMaterials=mode==0;
            p.enableSceneLights=sceneLights;p.showProxy=proxy;p.showRender=!proxy;
            p.showGuides=false;p.highlight=true;p.clearColor=GfVec4f(.055f,.058f,.065f,1);
            engine->Render(stage->GetPseudoRoot(),p);
            if(!engine->IsConverged())QTimer::singleShot(30,this,[this]{update();});
        }catch(const std::exception&e){rendererError=QString::fromUtf8(e.what());}
        catch(...){rendererError="Unexpected Hydra render error.";}
    }
    static lite::Button mouse(Qt::MouseButton b){
        return b==Qt::LeftButton?lite::Button::Left:b==Qt::MiddleButton?lite::Button::Middle:b==Qt::RightButton?lite::Button::Right:lite::Button::Other;
    }
    void mousePressEvent(QMouseEvent*e)override{
        if(drag!=lite::Drag::None)return;
        setFocus();last=e->position();auto m=e->modifiers();
        drag=lite::gesture(profile,mouse(e->button()),m.testFlag(Qt::AltModifier),m.testFlag(Qt::ShiftModifier),m.testFlag(Qt::ControlModifier),space);
        if(drag!=lite::Drag::None)grabMouse();
        if(drag==lite::Drag::Fly){setCursor(Qt::BlankCursor);elapsed.start();tick.start();}
    }
    void mouseMoveEvent(QMouseEvent*e)override{
        auto d=e->position()-last;last=e->position();
        switch(drag){
        case lite::Drag::Orbit:cam.orbit(d.x(),d.y());break;
        case lite::Drag::Pan:cam.pan(d.x(),d.y(),height());break;
        case lite::Drag::Dolly:cam.dolly((d.x()-d.y())*.04);break;
        case lite::Drag::Fly:{
            cam.look(d.x(),d.y());
            // Wrap near the viewport edge for continuous game-style free look.
            const auto pos=e->position();
            if(width()>40&&height()>40&&(pos.x()<12||pos.y()<12||pos.x()>width()-12||pos.y()>height()-12)){
                QPoint center=rect().center();last=QPointF(center);
                QCursor::setPos(mapToGlobal(center));
            }
            break;
        }
        default:return;
        }update();
    }
    void stopDrag(){drag=lite::Drag::None;tick.stop();keys.clear();unsetCursor();if(mouseGrabber()==this)releaseMouse();}
    void mouseReleaseEvent(QMouseEvent*e)override{if(e->buttons()==Qt::NoButton||(drag==lite::Drag::Fly&&e->button()==Qt::RightButton))stopDrag();}
    void focusOutEvent(QFocusEvent*e)override{stopDrag();space=false;QOpenGLWidget::focusOutEvent(e);}
    void wheelEvent(QWheelEvent*e)override{cam.dolly(e->angleDelta().y()/120.);update();e->accept();}
    void keyPressEvent(QKeyEvent*e)override{
        if(e->key()==Qt::Key_Space)space=true;
        if(drag==lite::Drag::Fly){keys.insert(e->key());e->accept();}
        else QOpenGLWidget::keyPressEvent(e);
    }
    void keyReleaseEvent(QKeyEvent*e)override{
        if(!e->isAutoRepeat()){keys.remove(e->key());if(e->key()==Qt::Key_Space)space=false;}
        QOpenGLWidget::keyReleaseEvent(e);
    }
};
class MainWindow final:public QMainWindow{
    Viewport*view;
    QTreeWidget*tree;
    QSlider*timeline;
    QLabel*frameLabel;
    QAction*payload;
    QFutureWatcher<Scene> watcher;
    Scene active;
    QString pending;
    bool pendingFull=false;
    QSettings settings{QCoreApplication::applicationDirPath()+"/3DLiteFast.ini",QSettings::IniFormat};
public:
    MainWindow(){
        setWindowTitle("3D Lite Fast");resize(1200,780);setAcceptDrops(true);
        auto*bar=addToolBar("Viewer");bar->setMovable(false);
        bar->addAction("Open…",this,[this]{auto p=QFileDialog::getOpenFileName(this,"Open a USD scene",{},"USD scenes (*.usd *.usda *.usdc *.usdz)");if(!p.isEmpty())open(p,false);});
        bar->addSeparator();bar->addWidget(new QLabel(" Navigation  "));
        auto*nav=new QComboBox;nav->addItems({"Maya","3ds Max","Blender","Houdini"});bar->addWidget(nav);
        auto*mode=new QComboBox;mode->addItems({"Materials","Clay","Wireframe"});bar->addWidget(mode);
        auto*lights=bar->addAction("Scene lights");lights->setCheckable(true);
        auto*purpose=new QComboBox;purpose->addItems({"Proxy","Render"});bar->addWidget(purpose);
        bar->addAction("Frame",this,[this]{if(active.stage)view->frame(active.center,active.radius);});
        payload=bar->addAction("Load payloads",this,[this]{if(!active.path.isEmpty())open(active.path,!active.full);});payload->setEnabled(false);
        auto*split=new QSplitter;view=new Viewport;tree=new QTreeWidget;
        tree->setHeaderLabels({"Prim","Type"});tree->setMinimumWidth(220);
        split->addWidget(view);split->addWidget(tree);split->setStretchFactor(0,1);split->setSizes({930,270});
        setCentralWidget(split);
        auto*bottom=new QToolBar("Timeline",this);addToolBar(Qt::BottomToolBarArea,bottom);bottom->setMovable(false);
        frameLabel=new QLabel("Static");timeline=new QSlider(Qt::Horizontal);timeline->setEnabled(false);timeline->setMinimumWidth(400);
        bottom->addWidget(frameLabel);bottom->addWidget(timeline);
        nav->setCurrentIndex(std::clamp(settings.value("navigation",0).toInt(),0,3));view->profile=lite::Profile(nav->currentIndex());
        connect(nav,&QComboBox::currentIndexChanged,this,[this](int i){view->profile=lite::Profile(i);settings.setValue("navigation",i);view->setFocus();});
        connect(mode,&QComboBox::currentIndexChanged,this,[this](int i){view->mode=i;view->update();view->setFocus();});
        connect(lights,&QAction::toggled,this,[this](bool b){view->sceneLights=b;view->update();});
        connect(purpose,&QComboBox::currentIndexChanged,this,[this](int i){view->proxy=i==0;view->update();});
        connect(tree,&QTreeWidget::itemSelectionChanged,this,[this]{auto i=tree->currentItem();view->select(i?i->data(0,Qt::UserRole).toString():QString());});
        connect(tree,&QTreeWidget::itemDoubleClicked,this,[this](QTreeWidgetItem*,int){view->frameSelected();view->setFocus();});
        connect(timeline,&QSlider::valueChanged,this,[this](int v){view->time=v;view->timeSample=true;frameLabel->setText(QString::number(v));view->update();});
        connect(&watcher,&QFutureWatcher<Scene>::finished,this,[this]{
            auto result=watcher.result();
            if(!pending.isEmpty()){auto p=pending;bool f=pendingFull;pending.clear();open(p,f);return;}
            if(!result.stage){statusBar()->showMessage(result.error);payload->setEnabled(bool(active.stage));return;}
            active=std::move(result);view->setScene(active);tree->clear();
            QHash<QString,QTreeWidgetItem*> nodes;
            for(auto&n:active.nodes){
                auto*i=new QTreeWidgetItem({n.name,n.type});
                i->setData(0,Qt::UserRole,n.path);
                if(nodes.contains(n.parent))nodes[n.parent]->addChild(i);else tree->addTopLevelItem(i);
                nodes[n.path]=i;
            }
            if(tree->topLevelItemCount())tree->topLevelItem(0)->setExpanded(true);
            payload->setEnabled(true);payload->setText(active.full?"Unload payloads":"Load payloads");
            setWindowTitle(QFileInfo(active.path).fileName()+" — 3D Lite Fast");
            auto lo=active.stage->GetStartTimeCode(),hi=active.stage->GetEndTimeCode();
            {QSignalBlocker block(timeline);bool ok=std::isfinite(lo)&&std::isfinite(hi)&&hi>lo&&lo>-1e8&&hi<1e8;
            timeline->setEnabled(ok);if(ok){timeline->setRange(int(std::floor(lo)),int(std::ceil(hi)));timeline->setValue(int(std::floor(lo)));frameLabel->setText(QString::number(lo));view->time=lo;view->timeSample=true;}else frameLabel->setText("Static");}
            statusBar()->showMessage(QString("%1 prims%2 · %3 · %4").arg(qulonglong(active.nodes.size())).arg(active.truncated?"+":"").arg(active.zUp?"Z-up":"Y-up").arg(active.full?"Payloads loaded":"Payloads deferred"));view->setFocus();
        });
        auto*esc=new QShortcut(QKeySequence(Qt::Key_Escape),this);connect(esc,&QShortcut::activated,this,&QWidget::close);
        auto*f=new QShortcut(QKeySequence(Qt::Key_F),this);connect(f,&QShortcut::activated,this,[this]{if(!view->selected.IsEmpty())view->frameSelected();else if(active.stage)view->frame(active.center,active.radius);});
        auto*o=new QShortcut(QKeySequence::Open,this);connect(o,&QShortcut::activated,bar->actions().front(),&QAction::trigger);
        auto*errors=new QTimer(this);errors->setInterval(500);connect(errors,&QTimer::timeout,this,[this]{if(!view->rendererError.isEmpty())statusBar()->showMessage(view->rendererError);});errors->start();
        statusBar()->showMessage("Drop a USD scene · RMB + WASD to fly · F to frame");
    }
    void open(QString path,bool full){
        path=QFileInfo(path).absoluteFilePath();auto ext=QFileInfo(path).suffix().toLower();
        if(!QStringList{"usd","usda","usdc","usdz"}.contains(ext)){statusBar()->showMessage("This prototype opens USD, USDA, USDC and USDZ.");return;}
        if(watcher.isRunning()){pending=path;pendingFull=full;return;}
        payload->setEnabled(false);statusBar()->showMessage("Opening "+QFileInfo(path).fileName()+"…");
        watcher.setFuture(QtConcurrent::run([path,full]{return readScene(path,full);}));
    }
protected:
    void dragEnterEvent(QDragEnterEvent*e)override{if(e->mimeData()->hasUrls())e->acceptProposedAction();}
    void dropEvent(QDropEvent*e)override{auto urls=e->mimeData()->urls();if(!urls.isEmpty()&&urls.first().isLocalFile()){open(urls.first().toLocalFile(),false);e->acceptProposedAction();}}
    void closeEvent(QCloseEvent*e)override{
        // Do not destroy USD while a worker is resolving a source. Keep the window responsive.
        if(watcher.isRunning()){statusBar()->showMessage("Waiting for current file access to finish; close again afterwards.");e->ignore();return;}
        QMainWindow::closeEvent(e);
    }
};
static void registerBundledPlugins(){
    const auto runtime=QCoreApplication::applicationDirPath()+"/usd-runtime";
    for(const auto&sub:QStringList{"lib/usd","bin/usd","plugin/usd","lib","plugin"}){
        auto dir=runtime+"/"+sub;
        if(QDir(dir).exists())PlugRegistry::GetInstance().RegisterPlugins(QDir::fromNativeSeparators(dir).toUtf8().toStdString()+"/");
    }
}
// CPU-only integration test: same native scene loader as the viewport.
static int validateOnly(int argc,char**argv){
    QCoreApplication app(argc,argv);
    registerBundledPlugins();
    const auto args=app.arguments();
    if(args.size()<4)return 64;
    auto scene=readScene(args.at(2),args.contains("--load-all"));
    QJsonObject json{{"opened",bool(scene.stage)},{"prims",int(scene.nodes.size())},
                     {"error",scene.error},{"radius",scene.radius}};
    QFile output(args.at(3));
    if(!output.open(QIODevice::WriteOnly|QIODevice::Truncate))return 65;
    output.write(QJsonDocument(json).toJson());
    return scene.stage?0:1;
}
int main(int argc,char**argv){
    if(argc>1&&std::string(argv[1])=="--validate-only")return validateOnly(argc,argv);

    QSurfaceFormat format;format.setRenderableType(QSurfaceFormat::OpenGL);format.setVersion(4,5);
    format.setProfile(QSurfaceFormat::CoreProfile);format.setDepthBufferSize(24);format.setStencilBufferSize(8);format.setSamples(0);
    QSurfaceFormat::setDefaultFormat(format);
    QApplication app(argc,argv);app.setApplicationName("3D Lite Fast");app.setStyle("Fusion");
    QPalette p;p.setColor(QPalette::Window,QColor("#242528"));p.setColor(QPalette::WindowText,QColor("#e1e3e5"));
    p.setColor(QPalette::Base,QColor("#18191c"));p.setColor(QPalette::AlternateBase,QColor("#25262a"));p.setColor(QPalette::Text,QColor("#e1e3e5"));
    p.setColor(QPalette::Button,QColor("#303236"));p.setColor(QPalette::ButtonText,QColor("#e1e3e5"));
    p.setColor(QPalette::Highlight,QColor("#227d91"));p.setColor(QPalette::HighlightedText,Qt::white);app.setPalette(p);
    registerBundledPlugins();
    MainWindow w;w.show();if(app.arguments().size()>1)w.open(app.arguments().at(1),false);
    return app.exec();
}
