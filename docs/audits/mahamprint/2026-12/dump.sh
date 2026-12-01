set -e
Q() { sudo -u postgres psql -d mahamprinter_db -At -c "$1"; }
{
Q "select json_build_object('t','BlogPost','id',id,'slug',slug,'title',title,'st',status::text,'f',json_build_object('content',content,'excerpt',excerpt,'faq',faq::text,'focusKeyword',\"focusKeyword\",'seoTitle',\"seoTitle\"))::text from \"BlogPost\""
Q "select json_build_object('t','LandingPage','id',id,'slug',slug,'title',title,'st','','f',json_build_object('bodyHtml',\"bodyHtml\",'description',description,'intro',intro,'h1',h1))::text from \"LandingPage\""
Q "select json_build_object('t','Category','id',id,'slug',slug,'title',title,'st',\"isActive\"::text,'f',json_build_object('description',description,'descriptionTop',\"descriptionTop\",'faq',faq::text,'seoTitle',\"seoTitle\"))::text from \"Category\""
Q "select json_build_object('t','Product','id',id,'slug',slug,'title',title,'st','','f',json_build_object('expertDescription',\"expertDescription\",'shortDescription',\"shortDescription\",'summaryDescription',\"summaryDescription\",'faq',faq::text,'features',features::text))::text from \"Product\""
Q "select json_build_object('t','Brand','id',id,'slug',slug,'title',title,'st','','f',json_build_object('description',description))::text from \"Brand\""
Q "select json_build_object('t','Page','id',id,'slug',slug,'title',title,'st','','f',json_build_object('contentHtml',\"contentHtml\",'blocks',blocks::text))::text from \"Page\""
Q "select json_build_object('t','Widget','id',id,'slug','','title',title,'st','','f',json_build_object('config',config::text))::text from \"Widget\""
Q "select json_build_object('t','MenuItem','id',id,'slug',url,'title',title,'st',\"isActive\"::text,'f',json_build_object())::text from \"MenuItem\""
Q "select json_build_object('t','FooterItem','id',id,'slug',url,'title',label,'st',\"isActive\"::text,'f',json_build_object())::text from \"FooterItem\""
} | gzip
